// All 12 cards stay mounted. Only their transform, opacity and content scale change.
function calendarLayout(width, rpx, mode, month, weeks) {
  var gap = 16 * rpx
  var scale = (width - gap * 2) / (3 * width)
  var cardHeight = 680 * rpx * scale
  return {
    height: mode === 'year' ? cardHeight * 4 + gap * 3 : (40 + (weeks || 6) * 104 + ((weeks || 6) - 1) * 8) * rpx,
    cards: Array.from({ length: 12 }, function (_, index) {
      var selected = index + 1 === month
      var distance = ((index + 1 - month + 18) % 12) - 6
      var x = mode === 'year' ? (index % 3) * (width * scale + gap) : selected ? 0 : (distance < 0 ? -1 : 1) * (width + gap)
      var y = mode === 'year' ? Math.floor(index / 3) * (cardHeight + gap) : 0
      var size = mode === 'year' ? scale : 1
      var opacity = mode === 'year' ? (selected ? 0.96 : 0.92) : selected ? 1 : 0
      return {
        month: index + 1,
        style: 'transform:translate3d(' + x.toFixed(3) + 'px,' + y.toFixed(3) + 'px,0) scale(' + size.toFixed(5) +
          ');opacity:' + opacity + ';z-index:' + (selected ? 12 : 1) + ';pointer-events:' +
          (mode === 'year' || selected ? 'auto' : 'none') + ';'
      }
    })
  }
}
module.exports = { calendarLayout: calendarLayout }
