const { pad, fmt, shiftMonth, monthCells } = require('../../utils/date')
const api = require('../../utils/api')
const { calendarLayout } = require('../../utils/calendar-layout')
const { reorderParts, partAtPoint } = require('../../utils/parts')
const { normalizeColor, customTheme } = require('../../utils/color')
const DEFAULT_PARTS = ['肩背', '臀腿', '有氧', '胸', '背', '肩', '手臂', '腿', '核心']

const THEMES = {
  green:  { name: '薄荷', deep: '#0E5B3C', main: '#1E9E66', light: '#D9F0E3', border: '#8FD3B2', soft: '#F1F6F3' },
  pink:   { name: '樱花', deep: '#B83A6B', main: '#F06BA0', light: '#FBD6E5', border: '#F0A0C0', soft: '#FDF1F6' },
  orange: { name: '橙汽', deep: '#C2541A', main: '#F08A3C', light: '#FFE0C7', border: '#F0B080', soft: '#FFF6EE' },
  blue:   { name: '天空', deep: '#1A5B8C', main: '#3C9EF0', light: '#D6EBF9', border: '#8FC8F0', soft: '#EFF7FC' },
  purple: { name: '香芋', deep: '#5B3A8C', main: '#8E6BF0', light: '#E6DBFA', border: '#B89FF0', soft: '#F6F1FE' }
}
const THEME_KEYS = Object.keys(THEMES)

function savedTheme() {
  var key = wx.getStorageSync('themeKey') || 'green', color = normalizeColor(wx.getStorageSync('customThemeColor'))
  return key === 'custom' && color ? { key: key, theme: customTheme(color) } : { key: THEMES[key] ? key : 'green', theme: THEMES[key] || THEMES.green }
}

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
    pendingDates: {},
    selectedParts: [],
    partsList: [],
    partsDeleteMode: false,
    draggingPart: '',
    dragPartStyle: '',
    calendar: [],
    yearGrid: [],
    viewMode: 'month',
    viewAnimating: false,
    calendarStageStyle: '',
    stats: { total: 0, month: 0, week: 0, streak: 0 },
    showColorWheel: false,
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
    var saved = savedTheme()
    var parts = getCustomParts()
    this.setData({
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      today: fmt(now),
      themeKey: saved.key,
      theme: saved.theme,
      partsList: parts.map(function (n) { return { name: n, selected: false } })
    })
    wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: this.data.theme.deep })
    this._pending = new Set()
    this.refreshViews()
  },

  onShow: function () {
    var saved = savedTheme()
    this.setData({ today: fmt(new Date()), themeKey: saved.key, theme: saved.theme })
    wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: saved.theme.deep })
    this.refreshViews()
    this.loadCheckins()
  },

  onHide: function () {
    this.onPartTouchCancel()
    this.finishCalendarTransition()
    this._calendarTouch = null
    this._loadRequest = (this._loadRequest || 0) + 1
    this.setData({ loading: false })
  },

  refreshViews: function () {
    this.setData(this.buildCalendarState())
    this.calcStats()
  },

  onUnload: function () {
    this._partDrag = null
    this._partTouch = null
    this._calendarDisposed = true
    if (this._calendarTimer) clearTimeout(this._calendarTimer)
    this._loadRequest = (this._loadRequest || 0) + 1
    this._calendarTouch = null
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

  buildCalendarState: function (overrides) {
    var d = Object.assign({}, this.data, overrides || {})
    var layout = calendarLayout(this._calendarWidth || 326, this._calendarRpx || 0.5, d.viewMode, d.month, monthCells(d.year, d.month).length / 7)
    var grid = layout.cards.map(function (card) {
      var cells = monthCells(d.year, card.month)
      // Six stable rows give every miniature the same size without replacing date nodes.
      while (cells.length < 42) cells.push({ key: String(cells.length), isEmpty: true, day: '', date: '' })
      return {
        month: card.month, isCurrent: card.month === d.month, style: card.style,
        cells: cells.map(function (cell) {
          return Object.assign({}, cell, {
            isChecked: !!d.checkins[cell.date], isToday: cell.date === d.today,
            isFuture: cell.date > d.today, isPending: !!d.pendingDates[cell.date], parts: d.checkins[cell.date] || []
          })
        })
      }
    })
    return { yearGrid: grid, calendar: grid[d.month - 1].cells,
      calendarStageStyle: 'height:' + layout.height.toFixed(3) + 'px;' }
  },

  onReady: function () { this.measureCalendar() },
  onResize: function () {
    var that = this
    if (wx.nextTick) wx.nextTick(function () { that.measureCalendar() })
    else this.measureCalendar()
  },
  measureCalendar: function () {
    if (!wx.createSelectorQuery) return
    var that = this
    wx.createSelectorQuery().in(this).select('.calendar-stage').boundingClientRect(function (rect) {
      if (!rect || !rect.width || that._calendarDisposed) return
      var info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      that._calendarWidth = rect.width
      that._calendarRpx = info.windowWidth / 750
      that.setData(that.buildCalendarState())
    }).exec()
  },

  finishCalendarTransition: function () {
    if (this._calendarTimer) clearTimeout(this._calendarTimer)
    this._calendarTimer = null
    this.setData({ viewAnimating: false })
  },
  animateCalendar: function (overrides) {
    if (this.data.viewAnimating) return false
    this._suppressCalendarTapUntil = Date.now() + 520
    this.setData(Object.assign({}, overrides, this.buildCalendarState(overrides), { viewAnimating: true }))
    this.calcStats()
    var that = this
    this._calendarTimer = setTimeout(function () {
      that._calendarTimer = null
      if (!that._calendarDisposed) that.setData({ viewAnimating: false })
    }, 520)
    return true
  },
  switchViewMode: function (e) {
    var mode = e && e.currentTarget && e.currentTarget.dataset.mode
    if (mode !== 'month' && mode !== 'year') mode = this.data.viewMode === 'month' ? 'year' : 'month'
    if (mode !== this.data.viewMode) this.animateCalendar({ viewMode: mode })
  },
  selectYearMonth: function (e) {
    if (this.data.viewMode !== 'year') return
    var month = Number(e.currentTarget.dataset.month)
    if (!Number.isInteger(month) || month < 1 || month > 12) return
    this.animateCalendar({ viewMode: 'month', month: month })
  },

  onCalendarTouchStart: function (e) {
    this._calendarTouch = null
    if (this.data.viewMode !== 'month' || this.data.viewAnimating || !e.touches || e.touches.length !== 1) return
    var touch = e.touches[0]
    this._calendarTouch = { x: touch.clientX, y: touch.clientY, id: touch.identifier, at: Date.now() }
  },
  onCalendarTouchMove: function (e) {
    if (!this._calendarTouch) return
    if (!e.touches || e.touches.length !== 1) { this.onCalendarTouchCancel(); return }
    var touch = e.touches[0]
    if (Math.abs(touch.clientX - this._calendarTouch.x) > 10 || Math.abs(touch.clientY - this._calendarTouch.y) > 10) {
      this._suppressCalendarTapUntil = Date.now() + 400
    }
  },
  onCalendarTouchEnd: function (e) {
    var start = this._calendarTouch
    this._calendarTouch = null
    if (!start || !e.changedTouches || !e.changedTouches.length) return
    var end = e.changedTouches[0]
    if (end.identifier !== start.id) return
    var dx = end.clientX - start.x, dy = end.clientY - start.y
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) this._suppressCalendarTapUntil = Date.now() + 400
    if (Date.now() - start.at > 800 || Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    this.changeMonth(dx < 0 ? 1 : -1)
  },
  onCalendarTouchCancel: function () {
    this._calendarTouch = null
    this._suppressCalendarTapUntil = Date.now() + 400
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
    if (this._partDrag || this.data.partsDeleteMode || Date.now() < (this._suppressPartTapUntil || 0)) return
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

  applyCheckinState: function (date, checked, parts, saving) {
    var checkins = Object.assign({}, this.data.checkins)
    if (checked) checkins[date] = parts
    else delete checkins[date]
    var pending = Object.assign({}, this.data.pendingDates)
    if (saving) pending[date] = true
    else delete pending[date]
    var patch = { checkins: checkins, pendingDates: pending }
    var month = Number(date.slice(5, 7)) - 1
    if (Number(date.slice(0, 4)) === this.data.year && this.data.yearGrid[month]) {
      var cells = this.data.yearGrid[month].cells
      var index = cells.findIndex(function (cell) { return cell.date === date })
      if (index >= 0) {
        var cell = Object.assign({}, cells[index], { isChecked: checked, parts: checked ? parts : [], isPending: saving })
        patch['yearGrid[' + month + '].cells[' + index + ']'] = cell
        if (month + 1 === this.data.month) patch['calendar[' + index + ']'] = cell
      }
    }
    // Updating one date keeps the other 11 calendars and their animations untouched.
    this.setData(patch)
    this.calcStats()
  },

  toggleDay: async function (e) {
    if (this.data.viewMode !== 'month' || this.data.viewAnimating || Date.now() < (this._suppressCalendarTapUntil || 0)) return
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
    var previous = this.data.checkins[date]
    var checked = !previous
    var parts = checked ? this.data.selectedParts.slice() : []
    this.applyCheckinState(date, checked, parts, true)
    try {
      var result = await api.call('setCheckin', { date: date, checked: checked, parts: parts })
      this.applyCheckinState(date, result.checked, result.parts, false)
      wx.showToast({ title: result.checked ? '已打卡' : '已取消', icon: 'none' })
    } catch (err) {
      this.applyCheckinState(date, !!previous, previous || [], false)
      api.showError(err, checked ? '打卡保存失败，请重试' : '取消保存失败，请重试')
      this._loaded = false
    } finally {
      this._pending.delete(date)
      if (!this._pending.size && !this._loaded) await this.loadCheckins()
    }
  },

  changeMonth: function (offset) {
    var next = shiftMonth(this.data.year, this.data.month, offset)
    if (next.year < 1900 || next.year > 2200) return
    this.animateCalendar(next)
  },
  changePeriod: function (offset) {
    if (this.data.viewAnimating) return
    if (this.data.viewMode === 'year') {
      var year = this.data.year + offset
      if (year < 1900 || year > 2200) return
      this.setData({ year: year })
      this.refreshViews()
    } else this.changeMonth(offset)
  },
  prevMonth: function () { this.changePeriod(-1) },
  nextMonth: function () { this.changePeriod(1) },

  openColorWheel: function () { this.setData({ showColorWheel: true }) },
  closeColorWheel: function () { this.setData({ showColorWheel: false }) },
  confirmWheelColor: function (e) {
    var color = normalizeColor(e.detail.color)
    if (!color) return
    var theme = customTheme(color)
    wx.setStorageSync('customThemeColor', color)
    wx.setStorageSync('themeKey', 'custom')
    this.setData({ themeKey: 'custom', theme: theme, showColorWheel: false })
    wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: theme.deep })
  },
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
  toggleDeleteParts: function () {
    this.endPartDrag(true)
    this.setData({ partsDeleteMode: !this.data.partsDeleteMode })
  },

  measureParts: function () {
    var that = this
    if (!wx.createSelectorQuery) return Promise.resolve(this._partRects || [])
    return new Promise(function (resolve) {
      wx.createSelectorQuery().in(that).selectAll('.part-wrap').boundingClientRect(function (rects) {
        that._partRects = rects || []
        resolve(that._partRects)
      }).exec()
    })
  },
  onPartTouchStart: function (e) {
    if (!e.touches || e.touches.length !== 1) return
    this._partTouch = e.touches[0]
    this.measureParts()
  },
  startPartDrag: async function (e) {
    if (this.data.partsDeleteMode || !this._partTouch) return
    var name = e.currentTarget.dataset.part
    var rects = await this.measureParts()
    if (!this._partTouch || this.data.partsDeleteMode || this._calendarDisposed) return
    var rect = rects.find(function (r) { return r.dataset.part === name })
    if (!rect) return
    this._partDrag = {
      name: name, original: this.data.partsList.slice(), rect: rect, id: this._partTouch.identifier,
      offsetX: this._partTouch.clientX - rect.left, offsetY: this._partTouch.clientY - rect.top
    }
    this._suppressPartTapUntil = Date.now() + 400
    this.setData({ draggingPart: name, dragPartStyle: 'left:' + rect.left + 'px;top:' + rect.top +
      'px;width:' + rect.width + 'px;height:' + rect.height + 'px;' })
  },
  onPartTouchMove: function (e) {
    if (!e.touches || e.touches.length !== 1) { this.onPartTouchCancel(); return }
    var touch = e.touches[0]
    this._partTouch = touch
    if (this._partDrag) this.updatePartDrag(touch, false)
  },
  updatePartDrag: function (touch, force) {
    var drag = this._partDrag
    if (!drag || touch.identifier !== drag.id) return
    var now = Date.now()
    if (!force && now - (this._partDragFrame || 0) < 16) return
    this._partDragFrame = now
    this.setData({ dragPartStyle: 'left:' + (touch.clientX - drag.offsetX) + 'px;top:' +
      (touch.clientY - drag.offsetY) + 'px;width:' + drag.rect.width + 'px;height:' + drag.rect.height + 'px;' })
    if (this._partReorderPending) return
    var target = partAtPoint(this._partRects || [], touch.clientX, touch.clientY)
    if (!target || target.dataset.part === drag.name) return
    var list = this.data.partsList
    var from = list.findIndex(function (p) { return p.name === drag.name })
    var to = list.findIndex(function (p) { return p.name === target.dataset.part })
    var next = reorderParts(list, from, to)
    if (next === list) return
    var that = this
    this._partReorderPending = true
    this.setData({ partsList: next }, function () {
      that.measureParts().finally(function () { that._partReorderPending = false })
    })
  },
  onPartTouchEnd: function (e) {
    if (this._partDrag && e.changedTouches && e.changedTouches[0]) this.updatePartDrag(e.changedTouches[0], true)
    this.endPartDrag(false)
    this._partTouch = null
  },
  onPartTouchCancel: function () {
    this.endPartDrag(true)
    this._partTouch = null
  },
  endPartDrag: function (cancel) {
    var drag = this._partDrag
    if (!drag) return
    var list = cancel ? drag.original : this.data.partsList
    this._partDrag = null
    this._partReorderPending = false
    this._suppressPartTapUntil = Date.now() + 400
    if (!cancel) wx.setStorageSync('customParts', list.map(function (p) { return p.name }))
    this.setData({ partsList: list, draggingPart: '', dragPartStyle: '',
      selectedParts: list.filter(function (p) { return p.selected }).map(function (p) { return p.name }) })
  },

  removePart: function (e) {
    var name = e.currentTarget.dataset.part
    var partsList = this.data.partsList.filter(function (p) { return p.name !== name })
    wx.setStorageSync('customParts', partsList.map(function (p) { return p.name }))
    var selectedParts = this.data.selectedParts.filter(function (s) { return s !== name })
    this.setData({ partsList: partsList, selectedParts: selectedParts })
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
          wx.removeStorageSync('customThemeColor')
          that.setData({
            checkins: {}, partsList: DEFAULT_PARTS.map(function (n) { return { name: n, selected: false } }),
            selectedParts: [], themeKey: 'green', theme: THEMES.green, partsDeleteMode: false,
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
