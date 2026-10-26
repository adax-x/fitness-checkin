const { createClient } = require('./client')
const client = createClient(wx)
function call(action, data) { return client.call(action, data) }
function showError(err, fallback) {
  console.error(err)
  var raw = err && (err.message || err.errMsg) || ''
  if (/这个颜色已被其他成员使用|主题颜色已被选择/.test(raw)) { wx.showToast({ title: '主题颜色已被选择', icon: 'none' }); return }
  var known = raw.match(/(?:当前云端尚未支持解散小组，未执行退出|小组不存在或已解散|你不是该小组成员|小组已满员（最多6人）|这个颜色已被其他成员使用|最多(?:加入|创建\/加入)6个小组，请先退出一个|邀请码无效或冲突，请联系创建者)/)
  wx.showToast({ title: known ? known[0] : fallback, icon: 'none' })
}
module.exports = { call: call, showError: showError }
