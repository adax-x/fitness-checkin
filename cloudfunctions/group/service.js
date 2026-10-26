const crypto = require('crypto')
const PALETTE = ['#00C853', '#00B8D4', '#2979FF', '#AA00FF', '#FF2D78', '#FF1744', '#FF6D00', '#FFAB00']
const idFor = (...values) => crypto.createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 32)
const timeOf = value => value ? new Date(value).getTime() || 0 : 0
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= '1900-01-01' &&
    !isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date && date <= today()
}
function text(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new Error(label + '不合法')
  return value.trim()
}
async function read(store, collection, id) {
  try { return (await store.collection(collection).doc(id).get()).data || null }
  catch (err) {
    if (/document(?:\.get:fail)?[^\n]*(?:not exist|not found)|DOCUMENT_NOT_FOUND/i.test(err.errMsg || err.message || '')) return null
    throw err
  }
}
function createService(db, storage) {
  const cmd = db.command
  async function all(collection, filter) {
    const rows = []
    let cursor = ''
    while (true) {
      const where = cursor ? cmd.and(filter, { _id: cmd.gt(cursor) }) : filter
      const { data } = await db.collection(collection).where(where).orderBy('_id', 'asc').limit(100).get()
      rows.push(...data)
      if (data.length < 100) return rows
      cursor = data[data.length - 1]._id
    }
  }
  async function member(store, groupId, openid) {
    text(groupId, 128, '小组ID')
    const group = await read(store, 'groups', groupId)
    if (!group || group.deleted) throw new Error('小组不存在或已解散')
    if (!(group.members || []).some(m => m.openid === openid)) throw new Error('你不是该小组成员')
    return group
  }
  const stateId = openid => idFor('user', openid)
  async function state(store, openid) {
    return await read(store, 'fitness_state', stateId(openid)) || { revision: 0, resetAt: 0 }
  }
  // Transactions support doc operations only. Reading the user revision first and
  // updating it on commit makes concurrent writers retry and re-run outside queries.
  async function userTransaction(openid, work) {
    return db.runTransaction(async tx => {
      const current = await state(tx, openid)
      const result = await work(tx, current)
      const { _id, ...data } = current
      await tx.collection('fitness_state').doc(stateId(openid)).set({ data: {
        ...data, revision: current.revision + 1
      } })
      return result
    })
  }
  async function myGroups(openid) {
    return (await all('groups', { 'members.openid': openid })).filter(g => !g.deleted)
  }
  async function personal(openid, range) {
    const filter = { _openid: openid }
    if (range) filter.date = cmd.gte(range[0]).and(cmd.lt(range[1]))
    const [rows, current] = await Promise.all([all('checkins', filter), state(db, openid)])
    const chosen = new Map()
    for (const row of rows) {
      if (!validDate(row.date)) continue
      if (current.resetAt && timeOf(row.updatedAt || row.createdAt) <= current.resetAt) continue
      const previous = chosen.get(row.date)
      if (!previous || row.schemaVersion === 2 || (previous.schemaVersion !== 2 && timeOf(row.createdAt) > timeOf(previous.createdAt))) chosen.set(row.date, row)
    }
    return [...chosen.values()].filter(row => row.checked !== false)
  }
  async function reserveCode(tx, groupId) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = String(crypto.randomInt(100000, 1000000))
      const reserved = await read(tx, 'invite_codes', code)
      if (reserved || (await db.collection('groups').where({ inviteCode: code }).count()).total) continue
      await tx.collection('invite_codes').doc(code).set({ data: { groupId } })
      return code
    }
    throw new Error('邀请码生成失败，请重试')
  }
  async function join(groupId, openid) {
    return userTransaction(openid, async tx => {
      const g = await read(tx, 'groups', groupId)
      if (!g || g.deleted) throw new Error('小组不存在或已解散')
      if (g.members.some(m => m.openid === openid)) return { groupId, already: true, group: g, openid }
      if ((await myGroups(openid)).length >= 6) throw new Error('最多加入6个小组，请先退出一个')
      if (g.members.length >= 6) throw new Error('小组已满员（最多6人）')
      const color = PALETTE.find(c => !g.members.some(m => m.color === c))
      g.members.push({ openid, color, avatar: '', nickname: '', joinAt: new Date(), sharingVersion: 2, shareHistory: false })
      const { _id, ...data } = g
      await tx.collection('groups').doc(groupId).set({ data })
      return { groupId, already: false, group: g, openid }
    })
  }
  return async function service(event, openid) {
    const { action } = event
    if (action === 'whoami') return { openid, apiVersion: 2 }
    if (action === 'listPersonal') {
      const after = event.after || ''
      if (typeof after !== 'string' || after.length > 128) throw new Error('分页参数不合法')
      const filter = { _openid: openid }
      if (after) filter._id = cmd.gt(after)
      const [{ data: rows }, current] = await Promise.all([
        db.collection('checkins').where(filter).orderBy('_id', 'asc').limit(100).get(), state(db, openid)
      ])
      return {
        checkins: rows.filter(r => validDate(r.date) && (!current.resetAt || timeOf(r.updatedAt || r.createdAt) > current.resetAt)).map(r => ({
          date: r.date, parts: Array.isArray(r.parts) ? [...new Set(r.parts.filter(p => typeof p === 'string' && p.length <= 10))] : [],
          checked: r.checked !== false, priority: r.schemaVersion === 2 ? 1 : 0, stamp: timeOf(r.createdAt)
        })),
        next: rows.length === 100 ? rows[99]._id : '', revision: current.revision
      }
    }
    // Compatibility for already-published clients. Personal rows are the source;
    // this endpoint deliberately cannot create or delete group records.
    if (action === 'syncCheckin') {
      if (!validDate(event.date) || typeof event.checked !== 'boolean') throw new Error('打卡日期或状态不合法')
      return { synced: (await myGroups(openid)).length }
    }
    if (action === 'setCheckin') {
      const { date, checked } = event
      if (!validDate(date) || typeof checked !== 'boolean') throw new Error('打卡日期或状态不合法')
      const parts = event.parts || []
      if (!Array.isArray(parts) || parts.length > 3 || new Set(parts).size !== parts.length || parts.some(p => typeof p !== 'string' || !p.trim() || p.length > 10)) throw new Error('训练部位不合法')
      return userTransaction(openid, async (tx, current) => {
        const id = idFor('checkin', openid, date)
        const existing = await read(tx, 'checkins', id)
        const now = new Date(Math.max(Date.now(), (current.resetAt || 0) + 1))
        await tx.collection('checkins').doc(id).set({ data: {
          _openid: openid, date, parts: checked ? parts : [], checked, schemaVersion: 2,
          createdAt: existing && existing.checked && timeOf(existing.updatedAt) > (current.resetAt || 0) ? existing.createdAt : now,
          updatedAt: now
        } })
        return { date, checked, parts: checked ? parts : [] }
      })
    }
    if (action === 'resetPersonal') {
      return userTransaction(openid, async (tx, current) => {
        current.resetAt = Math.max(Date.now(), (current.resetAt || 0) + 1)
        return { reset: true }
      })
    }
    if (action === 'create') {
      const name = text(event.name || '我的健身小组', 10, '小组名')
      const groupId = crypto.randomBytes(16).toString('hex')
      return userTransaction(openid, async tx => {
        if ((await myGroups(openid)).length >= 6) throw new Error('最多创建/加入6个小组，请先退出一个')
        const group = { name, creator: openid, inviteCode: await reserveCode(tx, groupId),
          members: [{ openid, color: PALETTE[0], avatar: '', nickname: '', joinAt: new Date(), sharingVersion: 2, shareHistory: false }], createdAt: new Date() }
        await tx.collection('groups').doc(groupId).set({ data: group })
        return { groupId, group: { ...group, _id: groupId }, openid }
      })
    }
    if (action === 'join') return join(text(event.groupId, 128, '小组ID'), openid)
    if (action === 'joinByCode') {
      if (typeof event.code !== 'string' || !/^\d{6}$/.test(event.code)) throw new Error('邀请码必须是6位数字')
      const { data } = await db.collection('groups').where({ inviteCode: event.code }).limit(2).get()
      const groups = data.filter(g => !g.deleted)
      if (groups.length !== 1) throw new Error('邀请码无效或冲突，请联系创建者')
      return join(groups[0]._id, openid)
    }
    if (action === 'myGroups') return { groups: await myGroups(openid), openid }
    if (action === 'ensureInviteCode') return db.runTransaction(async tx => {
      const g = await member(tx, event.groupId, openid)
      if (g.inviteCode) return { inviteCode: g.inviteCode }
      const code = await reserveCode(tx, event.groupId)
      await tx.collection('groups').doc(event.groupId).update({ data: { inviteCode: code } })
      return { inviteCode: code }
    })
    if (action === 'importHistory' || action === 'updateMember' || action === 'updateGroupName') return db.runTransaction(async tx => {
      const g = await member(tx, event.groupId, openid)
      if (action === 'updateGroupName') {
        const name = text(event.name, 10, '小组名')
        await tx.collection('groups').doc(event.groupId).update({ data: { name } })
        return { ok: true }
      }
      const me = g.members.find(m => m.openid === openid)
      if (action === 'importHistory') me.shareHistory = true
      else {
        const { field, value } = event
        if (field === 'color') {
          if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error('颜色不合法')
          if (g.members.some(m => m.openid !== openid && (m.color || '').toUpperCase() === value.toUpperCase())) throw new Error('这个颜色已被其他成员使用')
        } else if (field === 'nickname') text(value, 10, '昵称')
        else if (field === 'avatar') {
          const path = typeof value === 'string' ? value.split('/') : []
          if (path.length !== 6 || path[0] !== 'cloud:' || path[1] !== '' || !path[2] ||
              path[3] !== 'avatars' || path[4] !== openid || !/^[a-zA-Z0-9-]+\.png$/.test(path[5]) || value.length > 1024) throw new Error('头像不合法')
        } else throw new Error('字段不合法')
        me[field] = typeof value === 'string' ? value.trim() : value
      }
      await tx.collection('groups').doc(event.groupId).update({ data: { members: g.members } })
      return { ok: true }
    })
    if (action === 'listCheckins') {
      const { year, month, groupId } = event
      if (!Number.isInteger(year) || year < 1900 || year > 2200 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('年月不合法')
      const g = await member(db, groupId, openid)
      const prefix = year + '-' + String(month).padStart(2, '0')
      const range = [prefix + '-01', month === 12 ? (year + 1) + '-01-01' : year + '-' + String(month + 1).padStart(2, '0') + '-01']
      // Legacy shared rows grant visibility only to existing personal dates.
      const legacy = g.members.some(m => m.sharingVersion !== 2) ? await all('group_checkins', { groupId, date: cmd.gte(range[0]).and(cmd.lt(range[1])) }) : []
      const checkins = {}
      await Promise.all(g.members.map(async m => {
        const rows = await personal(m.openid, range)
        const shared = new Set(legacy.filter(r => r.openid === m.openid).map(r => r.date))
        for (const row of rows) {
          if (!m.shareHistory && timeOf(row.createdAt) < timeOf(m.joinAt) && !(m.sharingVersion !== 2 && shared.has(row.date))) continue
          if (!checkins[row.date]) checkins[row.date] = []
          checkins[row.date].push(m.openid)
        }
      }))
      const latest = await member(db, groupId, openid)
      if (JSON.stringify(latest.members.map(m => m.openid)) !== JSON.stringify(g.members.map(m => m.openid))) throw new Error('小组成员已更新，请重试')
      return { checkins }
    }
    if (action === 'getGroupAvatars') {
      const g = await member(db, event.groupId, openid)
      const fileList = [...new Set(g.members.map(m => m.avatar).filter(v => typeof v === 'string' && v.startsWith('cloud://')))]
      if (!fileList.length) return { urlMap: {} }
      const result = await storage.getTempFileURL({ fileList })
      await member(db, event.groupId, openid)
      const urlMap = {}
      result.fileList.forEach(f => { if (f.status === 0 && f.tempFileURL) urlMap[f.fileID] = f.tempFileURL })
      return { urlMap }
    }
    if (action === 'leaveGroup') {
      const result = await userTransaction(openid, async tx => {
        const g = await member(tx, event.groupId, openid)
        const deleted = g.creator === openid || g.members.length === 1
        if (deleted) await tx.collection('groups').doc(event.groupId).remove()
        else await tx.collection('groups').doc(event.groupId).update({ data: {
          members: g.members.filter(m => m.openid !== openid)
        } })
        return { left: true, deleted }
      })
      // Legacy cache is not authoritative; membership is revoked before cleanup.
      try { await db.collection('group_checkins').where(result.deleted ? { groupId: event.groupId } : { groupId: event.groupId, openid }).remove() }
      catch (err) { console.warn('Legacy cleanup failed', err) }
      return result
    }
    throw new Error('不支持的操作')
  }
}
module.exports = { createService, validDate, PALETTE }
