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
  var sequence = 0, workers = {}
  function pendingKey(openid) { return 'pendingGroupSync:' + openid }
  function pending(openid) { return runtime.getStorageSync(pendingKey(openid)) || {} }
  function mark(openid, date) {
    var saved = pending(openid)
    var version = Date.now() + ':' + (++sequence)
    saved[date] = { version: version, ready: false, checked: null }
    runtime.setStorageSync(pendingKey(openid), saved)
    return version
  }
  function ready(openid, date, version, checked) {
    var saved = pending(openid)
    if (!saved[date] || saved[date].version !== version) return
    saved[date] = { version: version, ready: true, checked: checked }
    runtime.setStorageSync(pendingKey(openid), saved)
  }
  function recover(openid) {
    var saved = pending(openid), changed = false
    Object.keys(saved).forEach(function (date) {
      if (queues[openid + ':' + date]) return
      var entry = saved[date]
      if (!entry || typeof entry !== 'object' || entry.ready === false) {
        saved[date] = { version: entry && entry.version || 'legacy', ready: true, checked: null }
        changed = true
      }
    })
    if (changed) runtime.setStorageSync(pendingKey(openid), saved)
  }
  function nextPending(openid) {
    var saved = pending(openid)
    var date = Object.keys(saved).find(function (day) {
      return saved[day].ready && !queues[openid + ':' + day]
    })
    return date ? { date: date, entry: saved[date] } : null
  }
  async function drain(openid) {
    var job
    while ((job = nextPending(openid))) {
      // Reconcile at execution time: another device may have changed this date
      // while a previous group request was in flight. This read is off the UI path.
      var result = await query(openid, { date: job.date }).limit(1).get()
      var latest = pending(openid)[job.date]
      if (!latest || latest.version !== job.entry.version || queues[openid + ':' + job.date]) continue
      var checked = result.data.some(function (r) { return r.checked !== false })
      await raw('syncCheckin', { date: job.date, checked: checked })
      var saved = pending(openid)
      // An older request must never acknowledge a newer save/cancel.
      if (saved[job.date] && saved[job.date].version === job.entry.version) {
        delete saved[job.date]
        runtime.setStorageSync(pendingKey(openid), saved)
      }
    }
  }
  function flush(openid) {
    if (workers[openid]) return workers[openid]
    var job = Promise.resolve().then(function () { return drain(openid) })
    workers[openid] = job
    job.then(function () {
      if (workers[openid] === job) delete workers[openid]
      if (nextPending(openid)) background(openid)
    }, function () {
      if (workers[openid] === job) delete workers[openid]
      // Keep the durable outbox. A later page load or save will retry.
    })
    return job
  }
  function background(openid) { flush(openid).catch(function () {}) }
  async function waitForWrites(openid) {
    var writes = Object.keys(queues).filter(function (key) { return key.indexOf(openid + ':') === 0 })
      .map(function (key) { return queues[key] })
    await Promise.all(writes)
  }
  async function flushReady(openid) {
    do { await flush(openid) } while (nextPending(openid))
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
      recover(openid)
      background(openid)
      return page(openid, data.after)
    }
    if (action === 'setCheckin') {
      var version
      try {
        var result = await serial(openid + ':' + data.date, async function () {
          version = mark(openid, data.date)
          var existing = await all(openid, { date: data.date })
          if (data.checked) {
            if (existing.length) {
              await db().collection('checkins').doc(existing[0]._id).update({ data: { parts: data.parts, checked: true } })
              for (var duplicate of existing.slice(1)) await db().collection('checkins').doc(duplicate._id).remove()
            } else await db().collection('checkins').add({ data: { date: data.date, parts: data.parts, createdAt: db().serverDate() } })
          } else {
            for (var row of existing) await db().collection('checkins').doc(row._id).remove()
          }
          ready(openid, data.date, version, data.checked)
          return { date: data.date, checked: data.checked, parts: data.checked ? data.parts : [] }
        })
        // The foreground promise ends at personal persistence, never at group sync.
        background(openid)
        return result
      } catch (err) {
        if (version) ready(openid, data.date, version, null)
        throw err
      }
    }
    if (action === 'resetPersonal') {
      var rows = await all(openid)
      var dates = Array.from(new Set(rows.map(function (r) { return r.date })))
      var versions = {}
      dates.forEach(function (date) { versions[date] = mark(openid, date) })
      try {
        for (var row of rows) await db().collection('checkins').doc(row._id).remove()
        dates.forEach(function (date) { ready(openid, date, versions[date], false) })
        await flushReady(openid)
        return { reset: true }
      } catch (err) {
        dates.forEach(function (date) { ready(openid, date, versions[date], null) })
        throw err
      }
    }
    if (action === 'listCheckins') {
      await waitForWrites(openid)
      recover(openid)
      await flushReady(openid)
      return raw(action, data)
    }
    if (action === 'importHistory') {
      await waitForWrites(openid)
      recover(openid)
      await flushReady(openid)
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
    if (action === 'updateMember' && data.field === 'color') {
      var list = (await raw('myGroups')).groups || []
      var current = list.find(function(g){return g._id === data.groupId})
      if (!current || !current.members.some(function(m){return m.openid === openid})) throw new Error('你不是该小组成员')
      if (current.members.some(function(m){return m.openid !== openid && (m.color || '').toUpperCase() === data.value.toUpperCase()})) throw new Error('这个颜色已被其他成员使用')
    }
    return raw(action, data)
  }
  return { call: call }
}
module.exports = { createLegacyClient: createLegacyClient }
