const { pad, fmt, shiftMonth, monthCells } = require('../../utils/date')
const api = require('../../utils/api')

const { buildCellStyle } = require('../../utils/group-calendar')
const { normalizeColor, colorTaken, colorInk } = require('../../utils/color')

Page({
  data: {
    group: {}, myGroupsList: [], year: 0, month: 0, today: '',
    calendar: [], groupCheckins: {}, colorMap: {}, kingOpenid: '', kingName: '',
    myInk: '#14362A', myOpenid: '', myAvatar: '', myNickname: '', myColor: '#00C853',
    inviteCodeInput: '', newGroupName: '', groupNameInput: '',
    showColorWheel: false, colorSaving: false, occupiedColors: [],
    showProfileModal: false, showSwitchModal: false, showInviteModal: false,
    showCreateModal: false, showRenameModal: false, showMemberModal: false, viewingMember: {},
    colorPalette: ['#00C853', '#00B8D4', '#2979FF', '#AA00FF', '#FF2D78', '#FF1744', '#FF6D00', '#FFAB00']
  },

  onLoad: function (query) {
    var now = new Date()
    this.setData({ year: now.getFullYear(), month: now.getMonth() + 1, today: fmt(now) })
    this._inviteGroupId = query && query.groupId
  },
  onShow: function () {
    this._visible = true
    this.setData({ today: fmt(new Date()) })
    if (this._mutating) return
    if (this._inviteGroupId) {
      var id = this._inviteGroupId
      this._inviteGroupId = ''
      this.joinGroup(id)
    } else this.loadMyGroup()
  },

  onHide: function () {
    this._visible = false
    this._selection = (this._selection || 0) + 1
    this._groupsRequest = (this._groupsRequest || 0) + 1
    this._checkinRequest = (this._checkinRequest || 0) + 1
  },

  runAction: async function (work, title) {
    if (this._mutating) return
    this._mutating = true
    wx.showLoading({ title: title || '处理中', mask: true })
    try { await work() }
    catch (err) { api.showError(err, title ? title + '失败，请重试' : '操作失败，请重试') }
    finally { this._mutating = false; wx.hideLoading() }
  },

  applyGroup: function (group, openid) {
    if (group && (typeof openid !== 'string' || !openid)) throw new Error('无法获取微信身份，请重新进入小程序')
    this._selection = (this._selection || 0) + 1
    this._checkinRequest = (this._checkinRequest || 0) + 1
    if (!group) {
      this.setData({ group: {}, colorMap: {}, groupCheckins: {}, calendar: [], kingOpenid: '', kingName: '',
        showColorWheel: false, occupiedColors: [], myInk: '#14362A', myOpenid: openid || '', myAvatar: '', myNickname: '', myColor: '#00C853',
        showProfileModal: false, showRenameModal: false, showInviteModal: false, showMemberModal: false })
      if (this._visible !== false) wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: '#0E5B3C' })
      return
    }
    var members = group.members.slice().sort(function (a, b) {
      if (a.openid === openid) return -1
      if (b.openid === openid) return 1
      return 0
    })
    var me = members.find(function (m) { return m.openid === openid }) || {}
    this._myAvatarFileID = me.avatar || ''
    members = members.map(function (m) {
      return Object.assign({}, m, { avatarFileID: m.avatar || '',
        avatar: m.avatar && m.avatar.indexOf('cloud://') === 0 ? '' : m.avatar || '' })
    })
    var colors = {}
    members.forEach(function (m) { colors[m.openid] = m.color })
    this.setData({
      group: Object.assign({}, group, { members: members }), myOpenid: openid, myInk: colorInk(me.color),
      myAvatar: me.avatar && me.avatar.indexOf('cloud://') !== 0 ? me.avatar : '', myNickname: me.nickname || '', myColor: me.color || '#00C853',
      occupiedColors: members.filter(function(m){return m.openid !== openid}).map(function(m){return m.color}),
      colorMap: colors, groupCheckins: {}, kingOpenid: '', kingName: ''
    })
    if (this._visible !== false) wx.setNavigationBarColor({ frontColor: this.data.myInk === '#FFFFFF' ? '#ffffff' : '#000000', backgroundColor: this.data.myColor })
    this.renderCalendar()
    this.ensureInviteCode(group)
    this.loadAvatars(group)
  },

  loadMyGroup: async function (preferredId) {
    var request = this._groupsRequest = (this._groupsRequest || 0) + 1
    var selection = this._selection || 0
    var id = preferredId || this.data.group._id || wx.getStorageSync('activeGroupId')
    try {
      var result = await api.call('myGroups')
      if (request !== this._groupsRequest || selection !== (this._selection || 0)) return
      var groups = result.groups || []
      var group = groups.find(function (g) { return g._id === id }) || groups[0]
      this.setData({ myGroupsList: groups })
      this.applyGroup(group, result.openid)
      if (group) {
        wx.setStorageSync('activeGroupId', group._id)
        await this.loadGroupCheckins()
      } else wx.removeStorageSync('activeGroupId')
    } catch (err) { api.showError(err, '加载小组失败，请重新进入页面重试') }
  },

  refreshMyGroupsList: async function () {
    var request = this._listRequest = (this._listRequest || 0) + 1
    try {
      var result = await api.call('myGroups')
      if (request === this._listRequest) this.setData({ myGroupsList: result.groups || [] })
    } catch (err) { api.showError(err, '加载小组列表失败') }
  },

  ensureInviteCode: async function (group) {
    if (group.inviteCode) return
    var selection = this._selection
    try {
      var result = await api.call('ensureInviteCode', { groupId: group._id })
      if (selection === this._selection && this.data.group._id === group._id) this.setData({ 'group.inviteCode': result.inviteCode })
    } catch (err) { api.showError(err, '邀请码加载失败，请重试') }
  },

  loadAvatars: async function (group) {
    if (!group.members.some(function (m) { return m.avatar && m.avatar.indexOf('cloud://') === 0 })) return
    var selection = this._selection
    try {
      var result = await api.call('getGroupAvatars', { groupId: group._id })
      if (selection !== this._selection || this.data.group._id !== group._id) return
      var members = this.data.group.members.map(function (m) {
        return Object.assign({}, m, { avatar: result.urlMap[m.avatarFileID] || m.avatar })
      })
      this.setData({ 'group.members': members, myAvatar: result.urlMap[this._myAvatarFileID] || this.data.myAvatar })
    } catch (err) { api.showError(err, '头像加载失败，请重新进入页面重试') }
  },

  openCreateModal: function () { this.setData({ showSwitchModal: false, showCreateModal: true, newGroupName: '' }) },
  closeCreateModal: function () { this.setData({ showCreateModal: false }) },
  onGroupNameInput: function (e) { this.setData({ newGroupName: e.detail.value }) },
  confirmCreate: function () {
    var that = this
    var name = (this.data.newGroupName || '').trim() || '我的健身小组'
    if (name.length > 10) { wx.showToast({ title: '名字最多10个字符', icon: 'none' }); return }
    return this.runAction(async function () {
      var result = await api.call('create', { name: name })
      that.setData({ showCreateModal: false, showSwitchModal: false })
      that.applyGroup(result.group, result.openid)
      wx.setStorageSync('activeGroupId', result.groupId)
      await that.refreshMyGroupsList()
      await that.loadGroupCheckins()
      that.askImportHistory(result.groupId)
    }, '创建')
  },

  acceptJoin: async function (action, data) {
    var that = this
    return this.runAction(async function () {
      var result = await api.call(action, data)
      that.setData({ showSwitchModal: false, inviteCodeInput: '' })
      that.applyGroup(result.group, result.openid)
      wx.setStorageSync('activeGroupId', result.groupId)
      await that.refreshMyGroupsList()
      await that.loadGroupCheckins()
      wx.showToast({ title: result.already ? '已在小组中' : '加入成功', icon: 'success' })
      if (!result.already) that.askImportHistory(result.groupId)
    }, '加入')
  },
  joinGroup: function (id) { return this.acceptJoin('join', { groupId: id }) },
  onInviteCodeInput: function (e) { this.setData({ inviteCodeInput: e.detail.value }) },
  joinByCode: function () {
    var code = (this.data.inviteCodeInput || '').trim()
    if (!/^\d{6}$/.test(code)) { wx.showToast({ title: '请输入6位数字邀请码', icon: 'none' }); return }
    return this.acceptJoin('joinByCode', { code: code })
  },

  askImportHistory: function (groupId) {
    var that = this
    wx.showModal({
      title: '导入历史打卡', content: '是否将入组前的个人打卡也展示在这个小组中？', confirmText: '同步', cancelText: '不同步',
      success: function (res) {
        if (res.confirm) {
          // The create/join action has finished before the user can confirm this modal.
          that.importMyHistory(groupId)
        }
      }
    })
  },
  importMyHistory: function (groupId) {
    var that = this
    return this.runAction(async function () {
      await api.call('importHistory', { groupId: groupId })
      if (that.data.group._id === groupId) await that.loadGroupCheckins()
      wx.showToast({ title: '已同步', icon: 'success' })
    }, '同步')
  },

  loadGroupCheckins: async function () {
    var groupId = this.data.group._id
    if (!groupId) return
    var year = this.data.year, month = this.data.month
    var request = this._checkinRequest = (this._checkinRequest || 0) + 1
    this.setData({ groupCheckins: {}, kingOpenid: '', kingName: '' })
    this.renderCalendar()
    try {
      var result = await api.call('listCheckins', { groupId: groupId, year: year, month: month })
      if (request !== this._checkinRequest || this.data.group._id !== groupId || this.data.year !== year || this.data.month !== month) return
      this.setData({ groupCheckins: result.checkins || {} })
      this.renderCalendar()
      this.calcKing()
    } catch (err) {
      if (request !== this._checkinRequest) return
      api.showError(err, '小组打卡加载失败，请重试')
      if (/不是该小组成员|已解散/.test(err.message || err.errMsg || '')) await this.loadMyGroup()
    }
  },

  calcKing: function () {
    var counts = {}, members = this.data.group.members || []
    var prefix = this.data.year + '-' + pad(this.data.month)
    Object.keys(this.data.groupCheckins).forEach(function (date) {
      if (date.indexOf(prefix) !== 0) return
      Array.from(new Set(this.data.groupCheckins[date])).forEach(function (id) { counts[id] = (counts[id] || 0) + 1 })
    }, this)
    var sorted = members.slice().sort(function (a, b) { return (counts[b.openid] || 0) - (counts[a.openid] || 0) || a.openid.localeCompare(b.openid) })
    var king = sorted[0] && counts[sorted[0].openid] ? sorted[0] : null
    this.setData({ kingOpenid: king ? king.openid : '', kingName: king ? king.nickname || '健身王' : '' })
  },
  renderCalendar: function () {
    var d = this.data
    this.setData({ calendar: monthCells(d.year, d.month).map(function (cell) {
      return Object.assign({}, cell, { isToday: cell.date === d.today,
        cellStyle: cell.isEmpty ? 'background:transparent;' : buildCellStyle(d.groupCheckins[cell.date] || [], d.group.members || []) })
    }) })
  },
  changeMonth: function (offset) {
    var next = shiftMonth(this.data.year, this.data.month, offset)
    if (next.year < 1900 || next.year > 2200) return
    this.setData(next)
    return this.loadGroupCheckins()
  },
  prevMonth: function () { return this.changeMonth(-1) },
  nextMonth: function () { return this.changeMonth(1) },

  closeProfileModal: function () { this.setData({ showProfileModal: false }) },
  onMemberTap: function (e) {
    var member = e.currentTarget.dataset.member
    if (e.currentTarget.dataset.openid === this.data.myOpenid) this.setData({ showProfileModal: true })
    else this.setData({ showMemberModal: true, viewingMember: member || {} })
  },
  closeMemberModal: function () { this.setData({ showMemberModal: false }) },
  openSwitchModal: function () { this.refreshMyGroupsList(); this.setData({ showSwitchModal: true }) },
  closeSwitchModal: function () { this.setData({ showSwitchModal: false }) },
  copyInviteCode: function () {
    var code = String(this.data.group.inviteCode || '')
    if (!/^\d{6}$/.test(code)) { wx.showToast({ title: '邀请码尚未加载完成', icon: 'none' }); return }
    wx.setClipboardData({
      data: code,
      success: function () { wx.showToast({ title: '已复制到粘贴板', icon: 'success' }) },
      fail: function () { wx.showToast({ title: '复制失败，请重试', icon: 'none' }) }
    })
  },
  openInviteModal: function () { this.setData({ showInviteModal: true }) },
  closeInviteModal: function () { this.setData({ showInviteModal: false }) },
  switchGroup: function (e) {
    if (this._mutating) return
    var id = e.currentTarget.dataset.id
    var group = this.data.myGroupsList.find(function (g) { return g._id === id })
    if (!group) return
    this.setData({ showSwitchModal: false, showProfileModal: false, showRenameModal: false })
    this.applyGroup(group, this.data.myOpenid)
    wx.setStorageSync('activeGroupId', id)
    // Re-fetch members/profile instead of retaining a stale list snapshot.
    return this.loadMyGroup(id)
  },
  deleteGroup: function (e) {
    var id = e.currentTarget.dataset.id
    var group = this.data.myGroupsList.find(function (g) { return g._id === id })
    if (group) this.doLeaveGroup(group)
  },
  doLeaveGroup: function (group) {
    var that = this, isCreator = group.creator === this.data.myOpenid
    wx.showModal({
      title: isCreator ? '解散小组' : '退出小组',
      content: isCreator ? '解散「' + group.name + '」后，小组及所有成员在本组的记录将被清除，个人打卡保留。确定解散吗？' : '确定退出「' + group.name + '」吗？个人打卡保留。',
      confirmText: isCreator ? '解散' : '退出', confirmColor: '#E84545',
      success: function (res) {
        if (!res.confirm) return
        that.runAction(async function () {
          var result = await api.call('leaveGroup', { groupId: group._id })
          that.setData({ showSwitchModal: false })
          await that.loadMyGroup()
          wx.showToast({ title: result.deleted ? '已解散' : '已退出', icon: 'success' })
        })
      }
    })
  },

  updateProfile: function (field, value) {
    if (field === 'nickname' && (!value.trim() || value.trim().length > 10)) { wx.showToast({ title: '名字需为1至10个字符', icon: 'none' }); return }
    if (field === 'color') {
      value = normalizeColor(value)
      if (!value) return
      if (colorTaken(this.data.group.members, this.data.myOpenid, value)) { wx.showToast({ title: '主题颜色已被选择', icon: 'none' }); return }
    }
    var that = this, groupId = this.data.group._id
    return this.runAction(async function () {
      try { await api.call('updateMember', { groupId: groupId, field: field, value: value }) }
      catch (err) {
        if (field === 'color' && /这个颜色已被其他成员使用/.test(err.message || err.errMsg || '')) await that.loadMyGroup(groupId)
        throw err
      }
      await that.loadMyGroup(groupId)
      if (field === 'color') that.setData({ showColorWheel: false })
      wx.showToast({ title: '已保存', icon: 'success' })
    }, '保存')
  },
  openColorWheel: function () { this.setData({ showColorWheel: true }) },
  closeColorWheel: function () { if (!this._mutating) this.setData({ showColorWheel: false }) },
  confirmWheelColor: async function (e) {
    if (this._mutating) return
    this.setData({ colorSaving: true })
    try { await this.updateProfile('color', e.detail.color) }
    finally { this.setData({ colorSaving: false }) }
  },
  onChooseAvatar: function (e) {
    var that = this, groupId = this.data.group._id
    return this.runAction(async function () {
      var result = await wx.cloud.uploadFile({
        cloudPath: 'avatars/' + that.data.myOpenid + '/' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.png',
        filePath: e.detail.avatarUrl
      })
      // Do not delete the upload on ambiguous network failures: the server may have saved it.
      await api.call('updateMember', { groupId: groupId, field: 'avatar', value: result.fileID })
      await that.loadMyGroup(groupId)
      wx.showToast({ title: '头像已更新', icon: 'success' })
    }, '上传')
  },
  onNicknameInput: function (e) {
    var name = (e.detail.value || '').trim()
    if (name && name !== this.data.myNickname) return this.updateProfile('nickname', name)
  },
  chooseColor: function (e) {
    var color = e.currentTarget.dataset.color
    if (normalizeColor(color) !== normalizeColor(this.data.myColor)) return this.updateProfile('color', color)
  },
  openGroupNameModal: function () { this.setData({ showRenameModal: true, groupNameInput: this.data.group.name || '' }) },
  closeRenameModal: function () { this.setData({ showRenameModal: false }) },
  onGroupNameEditInput: function (e) { this.setData({ groupNameInput: e.detail.value }) },
  confirmGroupName: function () {
    var that = this, groupId = this.data.group._id, name = (this.data.groupNameInput || '').trim()
    if (!name || name.length > 10) { wx.showToast({ title: '名字需为1至10个字符', icon: 'none' }); return }
    return this.runAction(async function () {
      await api.call('updateGroupName', { groupId: groupId, name: name })
      that.setData({ showRenameModal: false })
      await that.loadMyGroup(groupId)
      wx.showToast({ title: '已保存', icon: 'success' })
    }, '保存')
  },
  onShareAppMessage: function () {
    return { title: '来和我一起健身打卡！', path: '/pages/group/group?groupId=' + encodeURIComponent(this.data.group._id || '') }
  }
})
