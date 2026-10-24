const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const PALETTE = ['#1E9E66', '#F06BA0', '#F08A3C', '#3C9EF0', '#8E6BF0', '#E8A33D']

function genInviteCode() {
  return String(Math.floor(100000 + Math.random() * 900000))
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  const action = event.action

  if (action === 'whoami') {
    return { openid: OPENID }
  }

  if (action === 'create') {
    // 检查我加入的小组数（最多6个）
    const myCount = await db.collection('groups').where({ 'members.openid': OPENID }).count()
    if (myCount.total >= 6) throw new Error('最多创建/加入6个小组，请先退出一个')
    // 生成6位唯一邀请码
    let inviteCode = genInviteCode()
    for (let i = 0; i < 10; i++) {
      const exist = await db.collection('groups').where({ inviteCode }).count()
      if (exist.total === 0) break
      inviteCode = genInviteCode()
    }
    const group = {
      name: event.name || '我的健身小组',
      creator: OPENID,
      inviteCode: inviteCode,
      members: [{ openid: OPENID, color: PALETTE[0], avatar: '', nickname: '', joinAt: new Date() }],
      createdAt: new Date()
    }
    const res = await db.collection('groups').add({ data: group })
    return { groupId: res._id, group: Object.assign({ _id: res._id }, group) }
  }

  if (action === 'join') {
    const groupId = event.groupId
    if (!groupId) throw new Error('缺少 groupId')
    // 检查我加入的小组数（最多6个）
    const myCount = await db.collection('groups').where({ 'members.openid': OPENID }).count()
    const doc = await db.collection('groups').doc(groupId).get()
    const g = doc.data
    if (!g) throw new Error('小组不存在')
    const exists = (g.members || []).find(m => m.openid === OPENID)
    if (exists) return { groupId: groupId, already: true, group: g }
    if (myCount.total >= 6) throw new Error('最多加入6个小组，请先退出一个')
    if ((g.members || []).length >= 6) throw new Error('小组已满员（最多6人）')
    const color = PALETTE[(g.members || []).length]
    await db.collection('groups').doc(groupId).update({
      data: { members: _.push([{ openid: OPENID, color: color, avatar: '', nickname: '', joinAt: new Date() }]) }
    })
    g.members.push({ openid: OPENID, color: color })
    return { groupId: groupId, already: false, group: g }
  }

  // 老小组补生成邀请码
  if (action === 'ensureInviteCode') {
    const groupId = event.groupId
    if (!groupId) throw new Error('缺少 groupId')
    const doc = await db.collection('groups').doc(groupId).get()
    const g = doc.data
    if (!g) throw new Error('小组不存在')
    if (g.inviteCode) return { inviteCode: g.inviteCode }
    let code = genInviteCode()
    for (let i = 0; i < 10; i++) {
      const exist = await db.collection('groups').where({ inviteCode: code }).count()
      if (exist.total === 0) break
      code = genInviteCode()
    }
    await db.collection('groups').doc(groupId).update({ data: { inviteCode: code } })
    return { inviteCode: code }
  }

  // 通过6位邀请码加入
  if (action === 'joinByCode') {
    const code = String(event.code || '').trim()
    if (!/^\d{6}$/.test(code)) throw new Error('邀请码必须是6位数字')
    const res = await db.collection('groups').where({ inviteCode: code }).get()
    if (res.data.length === 0) throw new Error('邀请码无效')
    const g = res.data[0]
    const exists = (g.members || []).find(m => m.openid === OPENID)
    if (exists) return { groupId: g._id, already: true, group: g }
    // 检查我加入的小组数（最多6个）
    const myCount = await db.collection('groups').where({ 'members.openid': OPENID }).count()
    if (myCount.total >= 6) throw new Error('最多加入6个小组，请先退出一个')
    if ((g.members || []).length >= 6) throw new Error('小组已满员（最多6人）')
    const color = PALETTE[(g.members || []).length]
    await db.collection('groups').doc(g._id).update({
      data: { members: _.push([{ openid: OPENID, color: color, avatar: '', nickname: '', joinAt: new Date() }]) }
    })
    g.members.push({ openid: OPENID, color: color })
    return { groupId: g._id, already: false, group: g }
  }

  if (action === 'myGroups') {
    const res = await db.collection('groups').where({ 'members.openid': OPENID }).limit(10).get()
    return { groups: res.data }
  }

  if (action === 'syncCheckin') {
    const { date, checked } = event
    if (!date) throw new Error('缺少 date')
    const myGroups = await db.collection('groups').where({ 'members.openid': OPENID }).limit(10).get()
    if (myGroups.data.length === 0) return { synced: 0 }
    let count = 0
    for (const g of myGroups.data) {
      if (checked) {
        const exist = await db.collection('group_checkins').where({ groupId: g._id, openid: OPENID, date }).get()
        if (exist.data.length === 0) {
          await db.collection('group_checkins').add({ data: { groupId: g._id, openid: OPENID, date, createdAt: new Date() } })
          count++
        }
      } else {
        await db.collection('group_checkins').where({ groupId: g._id, openid: OPENID, date }).remove()
      }
    }
    return { synced: count }
  }

  if (action === 'importHistory') {
    const { groupId, dates } = event
    if (!groupId || !Array.isArray(dates)) throw new Error('参数错误')
    let imported = 0
    for (const date of dates) {
      const exist = await db.collection('group_checkins').where({ groupId, openid: OPENID, date }).get()
      if (exist.data.length === 0) {
        await db.collection('group_checkins').add({ data: { groupId, openid: OPENID, date, createdAt: new Date() } })
        imported++
      }
    }
    return { imported: imported }
  }

  if (action === 'updateMember') {
    const { groupId, field, value } = event
    if (!groupId || !field) throw new Error('参数错误')
    if (field !== 'avatar' && field !== 'nickname' && field !== 'color') throw new Error('字段不合法')
    const doc = await db.collection('groups').doc(groupId).get()
    const g = doc.data
    if (field === 'color') {
      const conflict = (g.members || []).find(m => m.openid !== OPENID && m.color === value)
      if (conflict) throw new Error('这个颜色已被其他成员使用')
    }
    const members = (g.members || []).map(m => {
      if (m.openid === OPENID) m[field] = value
      return m
    })
    await db.collection('groups').doc(groupId).update({ data: { members } })
    return { ok: true }
  }

  // 所有人可改小组名
  if (action === 'updateGroupName') {
    const { groupId, name } = event
    if (!groupId || !name) throw new Error('参数错误')
    await db.collection('groups').doc(groupId).update({ data: { name: name } })
    return { ok: true, name: name }
  }

  if (action === 'listCheckins') {
    const { groupId, year, month } = event
    const prefix = year + '-' + String(month).padStart(2, '0')
    const res = await db.collection('group_checkins').where({
      groupId: groupId,
      date: db.RegExp({ regexp: '^' + prefix })
    }).limit(500).get()
    const map = {}
    res.data.forEach(c => {
      if (!map[c.date]) map[c.date] = []
      map[c.date].push(c.openid)
    })
    return { checkins: map }
  }

  // 退出小组
  if (action === 'leaveGroup') {
    const groupId = event.groupId
    if (!groupId) throw new Error('缺少 groupId')
    const doc = await db.collection('groups').doc(groupId).get()
    const g = doc.data
    if (!g) throw new Error('小组不存在')
    const isCreator = g.creator === OPENID
    // 从 members 移除自己
    const members = (g.members || []).filter(m => m.openid !== OPENID)
    if (members.length === 0) {
      // 没人了，直接删小组
      await db.collection('groups').doc(groupId).remove()
      await db.collection('group_checkins').where({ groupId }).remove()
      return { left: true, deleted: true, isCreator: isCreator }
    }
    await db.collection('groups').doc(groupId).update({ data: { members } })
    await db.collection('group_checkins').where({ groupId, openid: OPENID }).remove()
    return { left: true, deleted: false, isCreator: isCreator }
  }

  // 批量转头像临时 URL（云函数是管理员权限，不受存储权限限制）
  if (action === 'getAvatars') {
    const fileIDs = event.fileIDs || []
    if (fileIDs.length === 0) return { urlMap: {} }
    const res = await cloud.getTempFileURL({ fileList: fileIDs })
    const urlMap = {}
    res.fileList.forEach(f => { urlMap[f.fileID] = f.tempFileURL })
    return { urlMap: urlMap }
  }

  throw new Error('unknown action: ' + action)
}
