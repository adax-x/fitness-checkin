const db = wx.cloud.database()

function pad(n) { return n < 10 ? '0' + n : '' + n }
function fmt(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }

function buildCellStyle(openidsOnDay, colorMap) {
  if (!openidsOnDay || openidsOnDay.length === 0) return 'background:#E7EDE9;'
  var colors = openidsOnDay.map(function (o) { return colorMap[o] || '#cccccc' })
  var n = colors.length
  if (n === 1) return 'background:' + colors[0] + ';'
  if (n === 2) return 'background:linear-gradient(to bottom,' + colors[0] + ' 0 50%,' + colors[1] + ' 50% 100%);'
  if (n === 3) return 'background:conic-gradient(' + colors[0] + ' 0 120deg,' + colors[1] + ' 120deg 240deg,' + colors[2] + ' 240deg 360deg);'
  if (n === 4) {
    return 'background-image:linear-gradient(to right,' + colors[0] + ' 0 50%,' + colors[1] + ' 50% 100%),linear-gradient(to right,' + colors[2] + ' 0 50%,' + colors[3] + ' 50% 100%);background-size:100% 50%,100% 50%;background-position:top,bottom;background-repeat:no-repeat;'
  }
  var step = 100 / n
  var parts = []
  for (var i = 0; i < n; i++) parts.push(colors[i] + ' ' + (i * step) + '% ' + ((i + 1) * step) + '%')
  return 'background:linear-gradient(to bottom,' + parts.join(',') + ');'
}

Page({
  data: {
    group: {},
    myGroupsList: [],
    year: 2026, month: 9, today: '',
    calendar: [],
    groupCheckins: {},
    colorMap: {},
    kingOpenid: '',
    kingName: '',
    myOpenid: '',
    myAvatar: '',
    myNickname: '',
    inviteCodeInput: '',
    showProfileModal: false,
    showSwitchModal: false,
    showInviteModal: false,
    showCreateModal: false,
    newGroupName: '',
    groupNameInput: '',
    colorPalette: ['#00C853', '#00B8D4', '#2979FF', '#AA00FF', '#FF2D78', '#FF1744', '#FF6D00', '#FFAB00'],
    myColor: '',
    showRenameModal: false,
    showMemberModal: false,
    viewingMember: {}
  },

  onLoad: function (query) {
    var now = new Date()
    this.setData({
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      today: fmt(now)
    })
    if (query && query.groupId) {
      this.joinGroup(query.groupId)
    } else {
      this.loadMyGroup()
    }
  },

  onShow: function () {
    if (this.data.group && this.data.group._id) {
      this.loadGroupCheckins()
    }
  },

  // ===== 创建小组：先弹命名框 =====
  openCreateModal: function () {
    this.setData({ showSwitchModal: false, showCreateModal: true, newGroupName: '' })
  },
  closeCreateModal: function () {
    this.setData({ showCreateModal: false })
  },
  onGroupNameInput: function (e) {
    this.setData({ newGroupName: e.detail.value })
  },
  confirmCreate: function () {
    var name = (this.data.newGroupName || '').trim()
    if (!name) name = '我的健身小组'
    var that = this
    wx.showLoading({ title: '创建中' })
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'create', name: name }
    }).then(function (res) {
      wx.hideLoading()
      var g = res.result.group
      that.setData({
        group: g,
        colorMap: that.buildColorMap(g),
        showSwitchModal: false,
        showCreateModal: false
      })
      that.ensureInviteCode(g)
      that.refreshMyGroupsList()
      that.askImportHistory()
    }).catch(function (e) {
      wx.hideLoading()
      console.error(e)
      wx.showToast({ title: (e && e.message) || '创建失败', icon: 'none' })
    })
  },

  // ===== 通过 groupId 加入 =====
  joinGroup: function (groupId) {
    var that = this
    wx.showLoading({ title: '加入中' })
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'join', groupId: groupId }
    }).then(function (res) {
      wx.hideLoading()
      var g = res.result.group
      that.setData({ group: g, colorMap: that.buildColorMap(g) })
      that.ensureInviteCode(g)
      that.refreshMyGroupsList()
      that.loadGroupCheckins()
      wx.showToast({ title: res.result.already ? '已在小组中' : '加入成功', icon: 'success' })
      if (!res.result.already) that.askImportHistory()
    }).catch(function (e) {
      wx.hideLoading()
      console.error(e)
      wx.showToast({ title: (e && e.message) || '加入失败', icon: 'none' })
      that.loadMyGroup()
    })
  },

  onInviteCodeInput: function (e) {
    this.setData({ inviteCodeInput: e.detail.value })
  },

  // ===== 通过邀请码加入 =====
  joinByCode: function () {
    var code = (this.data.inviteCodeInput || '').trim()
    if (!/^\d{6}$/.test(code)) {
      wx.showToast({ title: '请输入6位数字邀请码', icon: 'none' })
      return
    }
    var that = this
    wx.showLoading({ title: '加入中' })
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'joinByCode', code: code }
    }).then(function (res) {
      wx.hideLoading()
      var g = res.result.group
      that.setData({
        group: g,
        colorMap: that.buildColorMap(g),
        inviteCodeInput: '',
        showSwitchModal: false
      })
      that.ensureInviteCode(g)
      that.refreshMyGroupsList()
      that.loadGroupCheckins()
      wx.showToast({ title: res.result.already ? '已在小组中' : '加入成功', icon: 'success' })
      if (!res.result.already) that.askImportHistory()
    }).catch(function (e) {
      wx.hideLoading()
      console.error(e)
      wx.showToast({ title: (e && e.message) || '加入失败', icon: 'none' })
    })
  },

  askImportHistory: function () {
    var that = this
    wx.showModal({
      title: '导入历史打卡',
      content: '是否把你在「打卡」页的所有历史记录同步到小组？',
      confirmText: '同步',
      cancelText: '不同步',
      success: function (res) {
        if (res.confirm) that.importMyHistory()
        else that.loadGroupCheckins()
      }
    })
  },

  importMyHistory: function () {
    var that = this
    wx.showLoading({ title: '同步中' })
    db.collection('checkins').field({ date: true }).limit(1000).get()
      .then(function (res) {
        var dates = res.data.map(function (x) { return x.date })
        return wx.cloud.callFunction({
          name: 'group',
          data: { action: 'importHistory', groupId: that.data.group._id, dates: dates }
        })
      })
      .then(function () {
        wx.hideLoading()
        wx.showToast({ title: '已同步', icon: 'success' })
        that.loadGroupCheckins()
      })
      .catch(function (e) {
        wx.hideLoading()
        console.error(e)
        wx.showToast({ title: '同步失败', icon: 'none' })
        that.loadGroupCheckins()
      })
  },

  // ===== 加载我加入的所有小组，默认显示第一个 =====
  loadMyGroup: function () {
    var that = this
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'myGroups' }
    }).then(function (res) {
      var groups = res.result.groups || []
      if (groups.length > 0) {
        var g = groups[0]
        that.setData({
          group: g,
          myGroupsList: groups,
          colorMap: that.buildColorMap(g)
        })
        that.fillMyProfile(g)
        that.ensureInviteCode(g)
        that.loadGroupCheckins()
      } else {
        that.setData({ group: {}, myGroupsList: [] })
      }
    }).catch(function (e) { console.error(e) })
  },

  refreshMyGroupsList: function () {
    var that = this
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'myGroups' }
    }).then(function (res) {
      that.setData({ myGroupsList: res.result.groups || [] })
    }).catch(function (e) { console.error(e) })
  },

  ensureInviteCode: function (g) {
    if (g.inviteCode) return
    var that = this
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'ensureInviteCode', groupId: g._id }
    }).then(function (res) {
      that.setData({ 'group.inviteCode': res.inviteCode })
    }).catch(function (e) { console.error(e) })
  },

  fillMyProfile: function (g) {
    var that = this
    wx.cloud.callFunction({ name: 'group', data: { action: 'whoami' } })
      .then(function (res) {
        var me = (g.members || []).find(function (m) { return m.openid === res.result.openid })
        if (me) {
          wx.setStorageSync('openid', res.result.openid)
          // 成员排序：自己排第一，其余按加入先后
          var sortedMembers = (g.members || []).slice().sort(function (a, b) {
            if (a.openid === res.result.openid) return -1
            if (b.openid === res.result.openid) return 1
            return 0
          })
          // 把 cloud:// 头像批量转成可访问的临时 URL
          var cloudFileIDs = sortedMembers.filter(function (m) {
            return m.avatar && m.avatar.indexOf('cloud://') === 0
          }).map(function (m) { return m.avatar })

          console.log('[调试] members 数组:', sortedMembers.map(function (m) {
            return { openid: m.openid, nickname: m.nickname, avatar: m.avatar }
          }))
          console.log('[调试] cloudFileIDs:', cloudFileIDs)

          var applyAvatars = function (members, urlMap) {
            return members.map(function (m) {
              if (m.avatar && urlMap[m.avatar]) {
                return Object.assign({}, m, { avatar: urlMap[m.avatar] })
              }
              return m
            })
          }

          var finish = function (urlMap) {
            var membersWithUrl = applyAvatars(sortedMembers, urlMap || {})
            var newGroup = Object.assign({}, g, { members: membersWithUrl })
            that.setData({
              group: newGroup,
              myOpenid: res.result.openid,
              myAvatar: (me.avatar && urlMap && urlMap[me.avatar]) || me.avatar || '',
              myNickname: me.nickname || '',
              myColor: me.color || '#1E9E66'
            })
            wx.setNavigationBarColor({
              frontColor: '#ffffff',
              backgroundColor: me.color || '#1E9E66'
            })
          }

          if (cloudFileIDs.length > 0) {
            wx.cloud.getTempFileURL({ fileList: cloudFileIDs }).then(function (urlRes) {
              var urlMap = {}
              urlRes.fileList.forEach(function (f) { urlMap[f.fileID] = f.tempFileURL })
              finish(urlMap)
            }).catch(function () {
              finish({})
            })
          } else {
            finish({})
          }
        }
      })
  },

  buildColorMap: function (g) {
    var map = {}
    ;(g.members || []).forEach(function (m) { map[m.openid] = m.color })
    return map
  },

  loadGroupCheckins: function () {
    var that = this
    if (!this.data.group._id) return
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'listCheckins', groupId: this.data.group._id, year: this.data.year, month: this.data.month }
    }).then(function (res) {
      var checkins = res.result.checkins || {}
      that.setData({ groupCheckins: checkins })
      that.renderCalendar()
      that.calcKing(checkins)
    }).catch(function (e) { console.error(e) })
  },

  calcKing: function (checkins) {
    var prefix = this.data.year + '-' + pad(this.data.month)
    var counts = {}
    Object.keys(checkins).forEach(function (date) {
      if (date.indexOf(prefix) !== 0) return
      checkins[date].forEach(function (openid) {
        counts[openid] = (counts[openid] || 0) + 1
      })
    })
    var king = ''
    var max = 0
    Object.keys(counts).forEach(function (o) {
      if (counts[o] > max) { max = counts[o]; king = o }
    })
    var kingName = ''
    if (king) {
      var m = (this.data.group.members || []).find(function (x) { return x.openid === king })
      kingName = (m && m.nickname) ? m.nickname : '健身王'
    }
    this.setData({ kingOpenid: king, kingName: kingName })
  },

  renderCalendar: function () {
    var d = this.data
    var firstDay = new Date(d.year, d.month - 1, 1)
    var lead = (firstDay.getDay() + 6) % 7
    var days = new Date(d.year, d.month, 0).getDate()
    var cal = []
    for (var i = 0; i < lead; i++) cal.push({ isEmpty: true, day: '', date: '', cellStyle: 'background:transparent;' })
    for (var dd = 1; dd <= days; dd++) {
      var date = d.year + '-' + pad(d.month) + '-' + pad(dd)
      var onList = d.groupCheckins[date] || []
      cal.push({
        isEmpty: false, day: dd, date: date,
        isToday: date === d.today,
        cellStyle: buildCellStyle(onList, d.colorMap)
      })
    }
    var remain = (7 - (lead + days) % 7) % 7
    for (var j = 0; j < remain; j++) cal.push({ isEmpty: true, day: '', date: '', cellStyle: 'background:transparent;' })
    this.setData({ calendar: cal })
  },

  prevMonth: function () {
    var y = this.data.year, m = this.data.month
    m--; if (m < 1) { m = 12; y-- }
    this.setData({ year: y, month: m })
    this.loadGroupCheckins()
  },

  nextMonth: function () {
    var y = this.data.year, m = this.data.month
    m++; if (m > 12) { m = 1; y++ }
    this.setData({ year: y, month: m })
    this.loadGroupCheckins()
  },

  // ===== 弹窗控制 =====
  openProfileModal: function () { this.setData({ showProfileModal: true }) },
  closeProfileModal: function () { this.setData({ showProfileModal: false }) },

  // 点头像：自己→改资料，别人→看信息
  onMemberTap: function (e) {
    var openid = e.currentTarget.dataset.openid
    var member = e.currentTarget.dataset.member
    if (openid === this.data.myOpenid) {
      this.setData({ showProfileModal: true })
    } else {
      this.setData({ showMemberModal: true, viewingMember: member || {} })
    }
  },
  closeMemberModal: function () { this.setData({ showMemberModal: false }) },

  openSwitchModal: function () {
    this.refreshMyGroupsList()
    this.setData({ showSwitchModal: true })
  },
  closeSwitchModal: function () { this.setData({ showSwitchModal: false }) },

  openInviteModal: function () { this.setData({ showInviteModal: true }) },
  closeInviteModal: function () { this.setData({ showInviteModal: false }) },

  // 切换到其他小组
  switchGroup: function (e) {
    var groupId = e.currentTarget.dataset.id
    var g = this.data.myGroupsList.find(function (x) { return x._id === groupId })
    if (!g) return
    this.setData({
      group: g,
      colorMap: this.buildColorMap(g),
      showSwitchModal: false
    })
    this.fillMyProfile(g)
    this.ensureInviteCode(g)
    this.loadGroupCheckins()
  },

  // 退出指定小组（列表右边删除按钮）
  deleteGroup: function (e) {
    var groupId = e.currentTarget.dataset.id
    var g = this.data.myGroupsList.find(function (x) { return x._id === groupId })
    if (!g) return
    this.doLeaveGroup(g)
  },

  // 退出当前小组
  leaveCurrentGroup: function () {
    if (!this.data.group._id) return
    this.doLeaveGroup(this.data.group)
  },

  doLeaveGroup: function (g) {
    var that = this
    var isCreator = g.creator === wx.getStorageSync('openid')
    var content = isCreator
      ? '你是「' + g.name + '」的创建者，退出后小组将被解散，所有成员的打卡记录都会被清空。确定退出吗？'
      : '确定要退出「' + g.name + '」吗？你的打卡记录会从该小组移除。'
    wx.showModal({
      title: isCreator ? '解散小组' : '退出小组',
      content: content,
      confirmText: isCreator ? '解散' : '退出',
      confirmColor: '#E84545',
      success: function (res) {
        if (!res.confirm) return
        wx.showLoading({ title: '处理中' })
        wx.cloud.callFunction({
          name: 'group',
          data: { action: 'leaveGroup', groupId: g._id }
        }).then(function () {
          wx.hideLoading()
          wx.showToast({ title: isCreator ? '已解散' : '已退出', icon: 'success' })
          // 如果退出的是当前小组，切到第一个；否则只刷新列表
          if (g._id === that.data.group._id) {
            that.setData({ showSwitchModal: false })
            that.loadMyGroup()
          } else {
            that.refreshMyGroupsList()
          }
        }).catch(function (e) {
          wx.hideLoading()
          console.error(e)
          wx.showToast({ title: '操作失败', icon: 'none' })
        })
      }
    })
  },

  // ===== 头像昵称 =====
  onChooseAvatar: function (e) {
    var avatarUrl = e.detail.avatarUrl
    var that = this
    wx.showLoading({ title: '上传中' })
    wx.cloud.uploadFile({
      cloudPath: 'avatars/' + Date.now() + '.png',
      filePath: avatarUrl
    }).then(function (upRes) {
      return wx.cloud.callFunction({
        name: 'group',
        data: { action: 'updateMember', groupId: that.data.group._id, field: 'avatar', value: upRes.fileID }
      })
    }).then(function () {
      wx.hideLoading()
      wx.showToast({ title: '头像已更新', icon: 'success' })
      that.loadMyGroup()
    }).catch(function (err) {
      wx.hideLoading()
      console.error(err)
      wx.showToast({ title: '头像更新失败', icon: 'none' })
    })
  },

  onNicknameInput: function (e) {
    var nickname = (e.detail.value || '').trim()
    if (!nickname) return
    var that = this
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'updateMember', groupId: this.data.group._id, field: 'nickname', value: nickname }
    }).then(function () {
      wx.showToast({ title: '已保存', icon: 'success' })
      that.loadMyGroup()
    })
  },

  // 选择成员颜色
  chooseColor: function (e) {
    var color = e.currentTarget.dataset.color
    var that = this
    // 如果点的就是当前颜色，不重复请求
    if (color === this.data.myColor) return
    wx.showLoading({ title: '保存中' })
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'updateMember', groupId: this.data.group._id, field: 'color', value: color }
    }).then(function () {
      wx.hideLoading()
      wx.showToast({ title: '颜色已更新', icon: 'success' })
      that.setData({ myColor: color })
      wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: color })
      that.loadMyGroup()
    }).catch(function (err) {
      wx.hideLoading()
      var msg = (err && err.message) || (err && err.errMsg) || '操作失败'
      // 提取真正的错误原因（云函数抛出的中文 error）
      var m = msg.match(/这个颜色已被其他成员使用/)
      if (m) msg = m[0]
      else if (msg.indexOf('cloud.callFunction:fail') >= 0) msg = '颜色被占用了，换一个吧'
      wx.showToast({ title: msg, icon: 'none' })
    })
  },

  // 修改小组名
  openGroupNameModal: function () {
    this.setData({ groupNameInput: this.data.group.name || '', showRenameModal: true })
  },
  closeRenameModal: function () {
    this.setData({ showRenameModal: false })
  },
  onGroupNameEditInput: function (e) {
    this.setData({ groupNameInput: e.detail.value })
  },
  confirmGroupName: function () {
    var name = (this.data.groupNameInput || '').trim()
    if (!name) return
    var that = this
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'updateGroupName', groupId: this.data.group._id, name: name }
    }).then(function () {
      wx.showToast({ title: '已保存', icon: 'success' })
      that.setData({ showRenameModal: false })
      that.loadMyGroup()
    }).catch(function (e) {
      wx.showToast({ title: '保存失败', icon: 'none' })
    })
  },

  onShareAppMessage: function () {
    var gid = this.data.group._id || ''
    return {
      title: '来和我一起健身打卡！',
      path: '/pages/group/group?groupId=' + gid
    }
  }
})
