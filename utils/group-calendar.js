function buildCellStyle(openids, members) {
  // Filter the displayed avatar list, so response order and duplicate records cannot reorder colors.
  var palette = (members || []).filter(function (m) { return openids.indexOf(m.openid) >= 0 }).map(function (m) { return m.color || '#9AAEA3' })
  if (!palette.length) return 'background:#E7EDE9;'
  if (palette.length === 1) return 'background:' + palette[0] + ';'
  if (palette.length === 3) return 'background:conic-gradient(from 0deg at 50% 50%,' + palette.map(function (c,i) { return c+' '+(i*120)+'deg '+((i+1)*120)+'deg' }).join(',') + ');'
  if (palette.length === 4) return 'background:linear-gradient(to right,'+palette[0]+' 50%,'+palette[1]+' 50%) top/100% 50% no-repeat,linear-gradient(to right,'+palette[2]+' 50%,'+palette[3]+' 50%) bottom/100% 50% no-repeat;'
  var step=100/palette.length
  return 'background:linear-gradient(to bottom,'+palette.map(function (c,i) {return c+' '+(i*step)+'% '+((i+1)*step)+'%'}).join(',')+');'
}
module.exports={buildCellStyle:buildCellStyle}
