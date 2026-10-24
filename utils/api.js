function call(action, data) {
  if (!wx.cloud) return Promise.reject(new Error('当前微信版本不支持云开发，请更新微信'))
  return wx.cloud.callFunction({ name: 'group', data: Object.assign({ action: action }, data || {}) })
    .then(function (res) { return res.result })
}
function showError(err, fallback) {
  console.error(err)
  var raw = err && (err.message || err.errMsg) || ''
  var known = raw.match(/(?:小组不存在或已解散|你不是该小组成员|小组已满员（最多6人）|这个颜色已被其他成员使用|最多(?:加入|创建\/加入)6个小组，请先退出一个|邀请码无效或冲突，请联系创建者)/)
  wx.showToast({ title: known ? known[0] : fallback, icon: 'none' })
}
module.exports = { call: call, showError: showError }
