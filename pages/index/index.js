const db = wx.cloud.database()
const DEFAULT_PARTS = ['肩背', '臀腿', '有氧', '胸', '背', '肩', '手臂', '腿', '核心']

const THEMES = {
  green:  { name: '薄荷', deep: '#0E5B3C', main: '#1E9E66', light: '#D9F0E3', border: '#8FD3B2', soft: '#F1F6F3' },
  pink:   { name: '樱花', deep: '#B83A6B', main: '#F06BA0', light: '#FBD6E5', border: '#F0A0C0', soft: '#FDF1F6' },
  orange: { name: '橙汽', deep: '#C2541A', main: '#F08A3C', light: '#FFE0C7', border: '#F0B080', soft: '#FFF6EE' },
  blue:   { name: '天空', deep: '#1A5B8C', main: '#3C9EF0', light: '#D6EBF9', border: '#8FC8F0', soft: '#EFF7FC' },
  purple: { name: '香芋', deep: '#5B3A8C', main: '#8E6BF0', light: '#E6DBFA', border: '#B89FF0', soft: '#F6F1FE' }
}
const THEME_KEYS = Object.keys(THEMES)

function pad(n) { return n < 10 ? '0' + n : '' + n }
function fmt(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
function getCustomParts() {
  var saved = wx.getStorageSync('customParts')
  if (Array.isArray(saved) && saved.length) return saved
  return DEFAULT_PARTS.slice()
}

Page({
  data: {
    year: 2026, month: 9, today: '',
    checkins: {},
    selectedParts: [],
    partsList: [],
    partsEditable: false,
    calendar: [],
    yearGrid: [],
    viewMode: 'month',
    stats: { total: 0, month: 0, week: 0, streak: 0 },
    themeKey: 'green',
    theme: THEMES.green,
    themeList: THEME_KEYS.map(function (k) { return { key: k, name: THEMES[k].name, deep: THEMES[k].deep } }),
    showPartModal: false,
    partModalTitle: '',
    partStats: [],
    showAddPartModal: false,
    newPartName: ''
  },

  onLoad: function () {
    var now = new Date()
    var savedTheme = wx.getStorageSync('themeKey') || 'green'
    var parts = getCustomParts()
    this.setData({
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      today: fmt(now),
      themeKey: THEMES[savedTheme] ? savedTheme : 'green',
      theme: THEMES[THEMES[savedTheme] ? savedTheme : 'green'],
      partsList: parts.map(function (n) { return { name: n, selected: false } })
    })
    wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: this.data.theme.deep })
    this.loadCheckins()
  },

  onShow: function () {
    var saved = wx.getStorageSync('themeKey') || 'green'
    if (this.data.themeKey !== saved && THEMES[saved]) {
      this.setData({ themeKey: saved, theme: THEMES[saved] })
      wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: THEMES[saved].deep })
    }
  },

  loadCheckins: function () {
    var that = this
    wx.showLoading({ title: '加载中' })
    db.collection('checkins').field({ date: true, parts: true }).limit(1000).get()
      .then(function (res) {
        var map = {}
        res.data.forEach(function (item) { map[item.date] = item.parts || [] })
        that.setData({ checkins: map })
        that.renderCalendar()
        that.renderYearGrid()
        that.calcStats()
      })
      .catch(function (err) {
        console.error(err)
        wx.showToast({ title: '加载失败', icon: 'none' })
      })
      .finally(function () { wx.hideLoading() })
  },

  renderCalendar: function () {
    var d = this.data
    var firstDay = new Date(d.year, d.month - 1, 1)
    var lead = (firstDay.getDay() + 6) % 7
    var days = new Date(d.year, d.month, 0).getDate()
    var cal = []
    for (var i = 0; i < lead; i++) cal.push({ isEmpty: true, day: '', date: '' })
    for (var dd = 1; dd <= days; dd++) {
      var date = d.year + '-' + pad(d.month) + '-' + pad(dd)
      cal.push({
        isEmpty: false, day: dd, date: date,
        isFuture: date > d.today,
        isToday: date === d.today,
        isChecked: !!d.checkins[date],
        parts: d.checkins[date] || []
      })
    }
    var remain = (7 - (lead + days) % 7) % 7
    for (var j = 0; j < remain; j++) cal.push({ isEmpty: true, day: '', date: '' })
    this.setData({ calendar: cal })
  },

  // 年视图：12个月份迷你网格
  renderYearGrid: function () {
    var d = this.data
    var grid = []
    for (var m = 1; m <= 12; m++) {
      var firstDay = new Date(d.year, m - 1, 1)
      var lead = (firstDay.getDay() + 6) % 7
      var days = new Date(d.year, m, 0).getDate()
      var cells = []
      for (var i = 0; i < lead; i++) cells.push({ isEmpty: true })
      for (var dd = 1; dd <= days; dd++) {
        var date = d.year + '-' + pad(m) + '-' + pad(dd)
        cells.push({ day: dd, isChecked: !!d.checkins[date], isToday: date === d.today })
      }
      grid.push({ month: m, cells: cells, isCurrent: m === d.month })
    }
    this.setData({ yearGrid: grid })
  },

  switchViewMode: function () {
    this.setData({ viewMode: this.data.viewMode === 'month' ? 'year' : 'month' })
  },

  calcStats: function () {
    var checkins = this.data.checkins
    var dates = Object.keys(checkins)
    var total = dates.length
    var prefix = this.data.year + '-' + pad(this.data.month)
    var monthCount = dates.filter(function (x) { return x.indexOf(prefix) === 0 }).length
    var now = new Date()
    var day = (now.getDay() + 6) % 7
    var mon = new Date(now); mon.setDate(now.getDate() - day)
    var sun = new Date(mon); sun.setDate(mon.getDate() + 6)
    var weekCount = 0
    for (var d = new Date(mon); d <= sun; d.setDate(d.getDate() + 1)) {
      if (checkins[fmt(d)]) weekCount++
    }
    var streak = 0
    var s = new Date(now)
    if (!checkins[fmt(s)]) s.setDate(s.getDate() - 1)
    while (checkins[fmt(s)]) { streak++; s.setDate(s.getDate() - 1) }
    this.setData({ stats: { total: total, month: monthCount, week: weekCount, streak: streak } })
  },

  togglePart: function (e) {
    var name = e.currentTarget.dataset.part
    var partsList = this.data.partsList.map(function (p) { return { name: p.name, selected: p.selected } })
    var idx = -1
    for (var i = 0; i < partsList.length; i++) { if (partsList[i].name === name) { idx = i; break } }
    if (idx < 0) return
    if (partsList[idx].selected) {
      partsList[idx].selected = false
    } else {
      var count = 0
      partsList.forEach(function (p) { if (p.selected) count++ })
      if (count >= 3) { wx.showToast({ title: '最多选3个部位', icon: 'none' }); return }
      partsList[idx].selected = true
    }
    var selectedParts = partsList.filter(function (p) { return p.selected }).map(function (p) { return p.name })
    this.setData({ partsList: partsList, selectedParts: selectedParts })
  },

  syncToGroup: function (date, checked) {
    wx.cloud.callFunction({
      name: 'group',
      data: { action: 'syncCheckin', date: date, checked: checked }
    }).catch(function (e) { console.warn('同步小组失败', e) })
  },

  toggleDay: function (e) {
    var date = e.currentTarget.dataset.date
    if (!date) return
    if (date > this.data.today) {
      wx.showToast({ title: '不能打卡未来日期', icon: 'none' })
      return
    }
    var that = this
    var checkins = {}
    Object.keys(this.data.checkins).forEach(function (k) { checkins[k] = that.data.checkins[k] })
    if (checkins[date]) {
      db.collection('checkins').where({ date: date }).remove()
        .then(function () {
          delete checkins[date]
          that.setData({ checkins: checkins })
          that.renderCalendar()
          that.renderYearGrid()
          that.calcStats()
          that.syncToGroup(date, false)
          wx.showToast({ title: '已取消', icon: 'none' })
        })
    } else {
      var parts = this.data.selectedParts.slice()
      db.collection('checkins').add({ data: { date: date, parts: parts, createdAt: db.serverDate() } })
        .then(function () {
          checkins[date] = parts
          that.setData({ checkins: checkins })
          that.renderCalendar()
          that.renderYearGrid()
          that.calcStats()
          that.syncToGroup(date, true)
          wx.showToast({ title: '已打卡' + (parts.length ? ' · ' + parts.join('+') : ''), icon: 'none' })
        })
        .catch(function (err) {
          console.error(err)
          wx.showToast({ title: '打卡失败', icon: 'none' })
        })
    }
  },

  prevMonth: function () {
    var y = this.data.year, m = this.data.month
    m--; if (m < 1) { m = 12; y-- }
    this.setData({ year: y, month: m }, function () {
      this.renderCalendar()
      this.renderYearGrid()
    }.bind(this))
  },
  nextMonth: function () {
    var y = this.data.year, m = this.data.month
    m++; if (m > 12) { m = 1; y++ }
    this.setData({ year: y, month: m }, function () {
      this.renderCalendar()
      this.renderYearGrid()
    }.bind(this))
  },

  switchTheme: function (e) {
    var key = e.currentTarget.dataset.key
    if (!THEMES[key]) return
    wx.setStorageSync('themeKey', key)
    this.setData({ themeKey: key, theme: THEMES[key] })
    wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: THEMES[key].deep })
  },

  showPartDetail: function (e) {
    var range = e.currentTarget.dataset.range
    var checkins = this.data.checkins
    var prefix = this.data.year + '-' + pad(this.data.month)
    var allParts = this.data.partsList.map(function (p) { return p.name })
    var counts = {}
    allParts.forEach(function (p) { counts[p] = 0 })
    Object.keys(checkins).forEach(function (date) {
      if (range === 'month' && date.indexOf(prefix) !== 0) return
      ;(checkins[date] || []).forEach(function (p) {
        if (counts[p] !== undefined) counts[p]++
      })
    })
    var arr = allParts.map(function (p) { return { name: p, count: counts[p] } })
      .sort(function (a, b) { return b.count - a.count })
    this.setData({
      showPartModal: true,
      partModalTitle: range === 'all' ? '累计各部位打卡次数' : (this.data.year + '年' + this.data.month + '月 · 各部位次数'),
      partStats: arr
    })
  },

  closePartModal: function () {
    this.setData({ showPartModal: false })
  },

  // ===== 部位自定义 =====
  toggleEditParts: function () {
    this.setData({ partsEditable: !this.data.partsEditable })
  },

  removePart: function (e) {
    var name = e.currentTarget.dataset.part
    var partsList = this.data.partsList.filter(function (p) { return p.name !== name })
    wx.setStorageSync('customParts', partsList.map(function (p) { return p.name }))
    var selectedParts = this.data.selectedParts.filter(function (s) { return s !== name })
    this.setData({ partsList: partsList, selectedParts: selectedParts })
  },

  // 部位排序：上移/下移
  movePart: function (e) {
    var dir = e.currentTarget.dataset.dir
    var name = e.currentTarget.dataset.part
    var partsList = this.data.partsList.slice()
    var idx = -1
    for (var i = 0; i < partsList.length; i++) { if (partsList[i].name === name) { idx = i; break } }
    if (idx < 0) return
    var target = dir === 'up' ? idx - 1 : idx + 1
    if (target < 0 || target >= partsList.length) return
    var tmp = partsList[idx]
    partsList[idx] = partsList[target]
    partsList[target] = tmp
    wx.setStorageSync('customParts', partsList.map(function (p) { return p.name }))
    this.setData({ partsList: partsList })
  },

  // 自定义添加部位弹窗
  openAddPartModal: function () {
    this.setData({ showAddPartModal: true, newPartName: '' })
  },
  closeAddPartModal: function () {
    this.setData({ showAddPartModal: false })
  },
  onNewPartInput: function (e) {
    this.setData({ newPartName: e.detail.value })
  },
  confirmAddPart: function () {
    var name = (this.data.newPartName || '').trim()
    if (!name) {
      wx.showToast({ title: '请输入名称', icon: 'none' }); return
    }
    if (this.data.partsList.some(function (p) { return p.name === name })) {
      wx.showToast({ title: '已存在', icon: 'none' }); return
    }
    var partsList = this.data.partsList.concat([{ name: name, selected: false }])
    wx.setStorageSync('customParts', partsList.map(function (p) { return p.name }))
    this.setData({ partsList: partsList, showAddPartModal: false })
  },

  resetAll: function () {
    var that = this
    wx.showModal({
      title: '确认重置',
      content: '将清空所有打卡记录、部位自定义、主题设置，恢复默认。此操作不可撤销。',
      confirmText: '确认重置',
      confirmColor: '#d9534f',
      success: function (res) {
        if (!res.confirm) return
        db.collection('checkins').where({}).remove().then(function () {
          wx.removeStorageSync('customParts')
          wx.removeStorageSync('themeKey')
          that.setData({
            checkins: {},
            partsList: DEFAULT_PARTS.map(function (n) { return { name: n, selected: false } }),
            selectedParts: [],
            themeKey: 'green',
            theme: THEMES.green,
            partsEditable: false
          })
          wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: THEMES.green.deep })
          that.renderCalendar()
          that.renderYearGrid()
          that.calcStats()
          wx.showToast({ title: '已重置', icon: 'success' })
        }).catch(function (e) {
          console.error(e)
          wx.showToast({ title: '重置失败', icon: 'none' })
        })
      }
    })
  }
})
