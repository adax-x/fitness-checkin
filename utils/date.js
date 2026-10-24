function pad(n) { return String(n).padStart(2, '0') }
function fmt(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
function shiftMonth(year, month, offset) {
  var date = new Date(year, month - 1 + offset, 1)
  return { year: date.getFullYear(), month: date.getMonth() + 1 }
}
function monthCells(year, month) {
  var lead = (new Date(year, month - 1, 1).getDay() + 6) % 7
  var days = new Date(year, month, 0).getDate()
  var count = Math.ceil((lead + days) / 7) * 7
  return Array.from({ length: count }, function (_, index) {
    var day = index - lead + 1
    var isEmpty = day < 1 || day > days
    return { key: String(index), isEmpty: isEmpty, day: isEmpty ? '' : day,
      date: isEmpty ? '' : year + '-' + pad(month) + '-' + pad(day) }
  })
}
module.exports = { pad: pad, fmt: fmt, shiftMonth: shiftMonth, monthCells: monthCells }
