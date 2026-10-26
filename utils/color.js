function normalizeColor(color) {
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : ''
}
function hsvToHex(h, s, v) {
  h = ((h % 360) + 360) % 360
  s = Math.max(0, Math.min(1, s)); v = Math.max(0, Math.min(1, v))
  var c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c
  var rgb = h < 60 ? [c,x,0] : h < 120 ? [x,c,0] : h < 180 ? [0,c,x] : h < 240 ? [0,x,c] : h < 300 ? [x,0,c] : [c,0,x]
  return '#' + rgb.map(function (n) { return Math.round((n + m) * 255).toString(16).padStart(2, '0') }).join('').toUpperCase()
}
function hexToHsv(color) {
  color = normalizeColor(color) || '#00C853'
  var rgb = [1,3,5].map(function (i) { return parseInt(color.slice(i,i+2),16) / 255 })
  var r=rgb[0],g=rgb[1],b=rgb[2],v=Math.max(r,g,b),min=Math.min(r,g,b),d=v-min,h=0
  if (d) h = v === r ? ((g-b)/d+6)%6 : v === g ? (b-r)/d+2 : (r-g)/d+4
  return {h:h*60,s:v ? d/v : 0,v:v}
}
function wheelPoint(x,y,size) {
  var dx=x-size/2,dy=y-size/2
  return {h:(Math.atan2(dy,dx)*180/Math.PI+90+360)%360,s:Math.min(1,Math.sqrt(dx*dx+dy*dy)/(size/2))}
}
function colorTaken(members, openid, color) {
  color = normalizeColor(color)
  return !!color && (members || []).some(function (m) { return m.openid !== openid && normalizeColor(m.color) === color })
}
function colorInk(color) {
  color=normalizeColor(color)||'#00C853'
  var rgb=[1,3,5].map(function(i){var n=parseInt(color.slice(i,i+2),16)/255;return n<=.04045?n/12.92:Math.pow((n+.055)/1.055,2.4)})
  return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]>.179 ? '#14362A' : '#FFFFFF'
}
function customTheme(color) {
  color = normalizeColor(color) || '#1E9E66'
  var hsv = hexToHsv(color)
  function tint(amount) {
    return '#' + [1,3,5].map(function (i) { var n=parseInt(color.slice(i,i+2),16);return Math.round(n+(255-n)*amount).toString(16).padStart(2,'0') }).join('').toUpperCase()
  }
  return {name:'自定义',main:color,ink:colorInk(color),deep:hsvToHex(hsv.h,Math.max(.45,hsv.s),Math.min(.48,hsv.v)),light:tint(.83),border:tint(.52),soft:tint(.95)}
}
module.exports={normalizeColor:normalizeColor,hsvToHex:hsvToHex,hexToHsv:hexToHsv,wheelPoint:wheelPoint,colorTaken:colorTaken,customTheme:customTheme,colorInk:colorInk}
