// Adapter for the already-deployed API. New transactional writes are enabled
// only after whoami explicitly advertises apiVersion:2.
function createLegacyClient(runtime, raw) {
  var queues = {}
  function db() { return runtime.cloud.database() }
  function query(openid, extra) {
    return db().collection('checkins').where(Object.assign({}, extra || {}, { _openid: openid }))
  }
  async function page(openid, after) {
    var extra = after ? { _id: db().command.gt(after) } : {}
    var result = await query(openid, extra).orderBy('_id', 'asc').limit(20).get()
    return { checkins: result.data.map(function (row) {
      return { date: row.date, parts: Array.isArray(row.parts) ? row.parts : [], checked: row.checked !== false,
        priority: row.schemaVersion === 2 ? 1 : 0, stamp: row.createdAt ? new Date(row.createdAt).getTime() || 0 : 0 }
    }), next: result.data.length === 20 ? result.data[19]._id : '', revision: 0 }
  }
  async function all(openid, filter) {
    var rows = [], cursor = ''
    do {
      var extra = Object.assign({}, filter || {}, cursor ? { _id: db().command.gt(cursor) } : {})
      var result = await query(openid, extra).orderBy('_id', 'asc').limit(20).get()
      rows = rows.concat(result.data)
      cursor = result.data.length === 20 ? result.data[19]._id : ''
    } while (cursor)
    return rows
  }
  function serial(key, work) {
    var previous = queues[key] || Promise.resolve()
    var next = previous.catch(function () {}).then(work)
    queues[key] = next
    return next.finally(function () { if (queues[key] === next) delete queues[key] })
  }
  function pendingKey(openid) { return 'pendingGroupSync:' + openid }
  function mark(openid, date) {
    var saved = runtime.getStorageSync(pendingKey(openid)) || {}
    saved[date] = true
    runtime.setStorageSync(pendingKey(openid), saved)
  }
  async function sync(openid, date) {
    var result = await query(openid, { date: date }).limit(1).get()
    await raw('syncCheckin', { date: date, checked: result.data.some(function (r) { return r.checked !== false }) })
    var saved = runtime.getStorageSync(pendingKey(openid)) || {}
    delete saved[date]
    runtime.setStorageSync(pendingKey(openid), saved)
  }
  async function flush(openid) {
    var saved = runtime.getStorageSync(pendingKey(openid)) || {}
    for (var date of Object.keys(saved)) {
      await serial(openid + ':' + date, function () { return sync(openid, date) })
    }
  }
  async function avatars(groupId) {
    var groups = (await raw('myGroups')).groups || []
    var group = groups.find(function (g) { return g._id === groupId })
    if (!group) throw new Error('你不是该小组成员')
    var ids = Array.from(new Set(group.members.map(function (m) { return m.avatar })
      .filter(function (v) { return typeof v === 'string' && v.indexOf('cloud://') === 0 })))
    if (!ids.length) return { urlMap: {} }
    try { return await raw('getAvatars', { fileIDs: ids }) }
    catch (err) {
      if (!/unknown action:\s*getAvatars/.test(err.message || err.errMsg || '')) throw err
      var result = await runtime.cloud.getTempFileURL({ fileList: ids })
      var map = {}
      result.fileList.forEach(function (file) { if (file.status === 0 && file.tempFileURL) map[file.fileID] = file.tempFileURL })
      return { urlMap: map }
    }
  }
  async function call(action, data, openid) {
    if (action === 'listPersonal') {
      await flush(openid)
      return page(openid, data.after)
    }
    if (action === 'setCheckin') return serial(openid + ':' + data.date, async function () {
      mark(openid, data.date)
      var existing = await all(openid, { date: data.date })
      if (data.checked) {
        if (existing.length) {
          await db().collection('checkins').doc(existing[0]._id).update({ data: { parts: data.parts, checked: true } })
          for (var duplicate of existing.slice(1)) await db().collection('checkins').doc(duplicate._id).remove()
        } else await db().collection('checkins').add({ data: { date: data.date, parts: data.parts, createdAt: db().serverDate() } })
      } else {
        for (var row of existing) await db().collection('checkins').doc(row._id).remove()
      }
      await sync(openid, data.date)
      return { date: data.date, checked: data.checked, parts: data.checked ? data.parts : [] }
    })
    if (action === 'resetPersonal') {
      var rows = await all(openid)
      var dates = Array.from(new Set(rows.map(function (r) { return r.date })))
      dates.forEach(function (date) { mark(openid, date) })
      for (var row of rows) await db().collection('checkins').doc(row._id).remove()
      await flush(openid)
      return { reset: true }
    }
    if (action === 'importHistory') {
      var history = (await all(openid)).filter(function (r) { return r.checked !== false })
      var dates = Array.from(new Set(history.map(function (r) { return r.date })))
      for (var i = 0; i < dates.length; i += 10) await raw('importHistory', { groupId: data.groupId, dates: dates.slice(i, i + 10) })
      return { ok: true }
    }
    if (action === 'getGroupAvatars') return avatars(data.groupId)
    if (action === 'leaveGroup') {
      var groups = (await raw('myGroups')).groups || []
      var group = groups.find(function (g) { return g._id === data.groupId })
      if (group && group.creator === openid && group.members.length > 1) throw new Error('当前云端尚未支持解散小组，未执行退出')
    }
    return raw(action, data)
  }
  return { call: call }
}
module.exports = { createLegacyClient: createLegacyClient }
