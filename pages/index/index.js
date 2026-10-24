const { pad, fmt, shiftMonth, monthCells } = require('../../utils/date')
const api = require('../../utils/api')
const DEFAULT_PARTS = ['肩背', '臀腿', '有氧', '胸', '背', '肩', '手臂', '腿', '核心']

const THEMES = {
  green:  { name: '薄荷', deep: '#0E5B3C', main: '#1E9E66', light: '#D9F0E3', border: '#8FD3B2', soft: '#F1F6F3' },
  pink:   { name: '樱花', deep: '#B83A6B', main: '#F06BA0', light: '#FBD6E5', border: '#F0A0C0', soft: '#FDF1F6' },
  orange: { name: '橙汽', deep: '#C2541A', main: '#F08A3C', light: '#FFE0C7', border: '#F0B080', soft: '#FFF6EE' },
  blue:   { name: '天空', deep: '#1A5B8C', main: '#3C9EF0', light: '#D6EBF9', border: '#8FC8F0', soft: '#EFF7FC' },
  purple: { name: '香芋', deep: '#5B3A8C', main: '#8E6BF0', light: '#E6DBFA', border: '#B89FF0', soft: '#F6F1FE' }
}
const THEME_KEYS = Object.keys(THEMES)

function getCustomParts() {
  var saved = wx.getStorageSync('customParts')
  if (Array.isArray(saved)) return saved.filter(function (name, index) { return typeof name === 'string' && name.trim() && name.length <= 10 && saved.indexOf(name) === index })
  return DEFAULT_PARTS.slice()
}

Page({
  data: {
    year: 0, month: 0, today: '',
    loading: false,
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
    if (THEME_KEYS.indexOf(savedTheme) < 0) savedTheme = 'green'
    var parts = getCustomParts()
    this.setData({
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      today: fmt(now),
      themeKey: savedTheme,
      theme: THEMES[savedTheme],
      partsList: parts.map(function (n) { return { name: n, selected: false } })
    })
    wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: this.data.theme.deep })
    this._pending = new Set()
    this.refreshViews()
  },

  onShow: function () {
    var saved = wx.getStorageSync('themeKey') || 'green'
    if (THEME_KEYS.indexOf(saved) < 0) saved = 'green'
    this.setData({ today: fmt(new Date()), themeKey: saved, theme: THEMES[saved] })
    wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: THEMES[saved].deep })
    this.refreshViews()
    this.loadCheckins()
  },

  onHide: function () {
    this._loadRequest = (this._loadRequest || 0) + 1
    this.setData({ loading: false })
  },

  refreshViews: function () {
    this.renderCalendar()
    this.renderYearGrid()
    this.calcStats()
  },

  loadCheckins: async function () {
    if (this._resetting || (this._pending && this._pending.size)) return
    var request = this._loadRequest = (this._loadRequest || 0) + 1
    this.setData({ loading: true })
    this._loaded = false
    try {
      var map = {}, records = {}, after = '', revision
      do {
        var res = await api.call('listPersonal', { after: after })
        if (after && revision !== res.revision) throw new Error('记录已在其他设备更新，请刷新后重试')
        revision = res.revision
        res.checkins.forEach(function (item) {
          var previous = records[item.date]
          if (!previous || (item.priority || 0) > (previous.priority || 0) ||
              ((item.priority || 0) === (previous.priority || 0) && (item.stamp || 0) >= (previous.stamp || 0))) records[item.date] = item
        })
        after = res.next
      } while (after)
      if (request !== this._loadRequest) return
      Object.keys(records).forEach(function (date) { if (records[date].checked !== false) map[date] = records[date].parts })
      this.setData({ checkins: map })
      this._loaded = true
      this.refreshViews()
    } catch (err) {
      if (request === this._loadRequest) api.showError(err, '加载失败，请重新进入页面重试')
    } finally {
      if (request === this._loadRequest) this.setData({ loading: false })
    }
  },

  renderCalendar: function () {
    var d = this.data
    this.setData({ calendar: monthCells(d.year, d.month).map(function (cell) {
      return Object.assign({}, cell, {
        isFuture: cell.date > d.today, isToday: cell.date === d.today,
        isChecked: !!d.checkins[cell.date], parts: d.checkins[cell.date] || []
      })
    }) })
  },

  // 年视图：12个月份迷你网格
  renderYearGrid: function () {
    var d = this.data, grid = []
    for (var month = 1; month <= 12; month++) {
      grid.push({ month: month, isCurrent: month === d.month, cells: monthCells(d.year, month).map(function (cell) {
        return Object.assign({}, cell, { isChecked: !!d.checkins[cell.date], isToday: cell.date === d.today })
      }) })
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

  toggleDay: async function (e) {
    var date = e.currentTarget.dataset.date
    if (!date) return
    var today = fmt(new Date())
    if (today !== this.data.today) { this.setData({ today: today }); this.refreshViews() }
    if (date > today) { wx.showToast({ title: '不能打卡未来日期', icon: 'none' }); return }
    if (!this._loaded || this.data.loading || this._resetting) {
      wx.showToast({ title: '请等待记录加载完成', icon: 'none' }); return
    }
    if (this._pending.has(date)) return
    this._pending.add(date)
    this._loadRequest = (this._loadRequest || 0) + 1
    var checked = !this.data.checkins[date]
    try {
      var result = await api.call('setCheckin', { date: date, checked: checked, parts: checked ? this.data.selectedParts.slice() : [] })
      var checkins = Object.assign({}, this.data.checkins)
      if (result.checked) checkins[date] = result.parts
      else delete checkins[date]
      this.setData({ checkins: checkins })
      this.refreshViews()
      wx.showToast({ title: result.checked ? '已打卡' : '已取消', icon: 'none' })
    } catch (err) {
      api.showError(err, checked ? '打卡失败，请重试' : '取消失败，请重试')
      this._loaded = false
    } finally {
      this._pending.delete(date)
      if (!this._pending.size && !this._loaded) await this.loadCheckins()
    }
  },

  changeMonth: function (offset) {
    var next = shiftMonth(this.data.year, this.data.month, offset)
    if (next.year < 1900 || next.year > 2200) return
    this.setData(next)
    this.refreshViews()
  },
  prevMonth: function () { this.changeMonth(-1) },
  nextMonth: function () { this.changeMonth(1) },

  switchTheme: function (e) {
    var key = e.currentTarget.dataset.key
    if (THEME_KEYS.indexOf(key) < 0) return
    wx.setStorageSync('themeKey', key)
    this.setData({ themeKey: key, theme: THEMES[key] })
    wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: THEMES[key].deep })
  },

  showPartDetail: function (e) {
    var range = e.currentTarget.dataset.range
    var checkins = this.data.checkins
    var prefix = this.data.year + '-' + pad(this.data.month)
    var allParts = this.data.partsList.map(function (p) { return p.name })
    var counts = Object.create(null)
    allParts.forEach(function (p) { counts[p] = 0 })
    Object.keys(checkins).forEach(function (date) {
      if (range === 'month' && date.indexOf(prefix) !== 0) return
      ;(checkins[date] || []).forEach(function (p) {
        if (counts[p] === undefined) { counts[p] = 0; allParts.push(p) }
        counts[p]++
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
    if (!name || name.length > 10) {
      wx.showToast({ title: '请输入1至10字名称', icon: 'none' }); return
    }
    if (this.data.partsList.some(function (p) { return p.name === name })) {
      wx.showToast({ title: '已存在', icon: 'none' }); return
    }
    var partsList = this.data.partsList.concat([{ name: name, selected: false }])
    wx.setStorageSync('customParts', partsList.map(function (p) { return p.name }))
    this.setData({ partsList: partsList, showAddPartModal: false })
  },

  resetAll: function () {
    if (this._resetting || this.data.loading || (this._pending && this._pending.size)) {
      wx.showToast({ title: '请等待当前操作完成', icon: 'none' }); return
    }
    var that = this
    wx.showModal({
      title: '确认重置',
      content: '将清空个人及所有小组中的本人打卡记录，并恢复默认部位和主题。其他成员的记录不受影响，此操作不可撤销。',
      confirmText: '确认重置', confirmColor: '#d9534f',
      success: async function (res) {
        if (!res.confirm || that._resetting) return
        that._resetting = true
        that._loadRequest = (that._loadRequest || 0) + 1
        wx.showLoading({ title: '重置中', mask: true })
        try {
          await api.call('resetPersonal')
          wx.removeStorageSync('customParts')
          wx.removeStorageSync('themeKey')
          that.setData({
            checkins: {}, partsList: DEFAULT_PARTS.map(function (n) { return { name: n, selected: false } }),
            selectedParts: [], themeKey: 'green', theme: THEMES.green, partsEditable: false,
            showPartModal: false, showAddPartModal: false
          })
          wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: THEMES.green.deep })
          that._loaded = true
          that.refreshViews()
          wx.showToast({ title: '已重置', icon: 'success' })
        } catch (err) { api.showError(err, '重置失败，请重新加载后确认状态') }
        finally { that._resetting = false; wx.hideLoading(); await that.loadCheckins() }
      }
    })
  }

})
