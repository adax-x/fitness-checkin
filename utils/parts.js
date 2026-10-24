function reorderParts(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  var next = list.slice(), moved = next.splice(from, 1)[0]
  next.splice(to, 0, moved)
  return next
}
function partAtPoint(rects, x, y) {
  return rects.find(function (r) { return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom })
}
module.exports = { reorderParts: reorderParts, partAtPoint: partAtPoint }
