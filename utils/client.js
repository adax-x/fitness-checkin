const { createLegacyClient } = require('./legacy-client')
function createClient(runtime) {
  var legacy, cached, expires = 0
  function raw(action, data) {
    if (!runtime.cloud) return Promise.reject(new Error('当前微信版本不支持云开发，请更新微信'))
    return runtime.cloud.callFunction({ name: 'group', data: Object.assign({ action: action }, data || {}) })
      .then(function (res) {
        if (!res.result || typeof res.result !== 'object') throw new Error('云函数返回数据不完整')
        return res.result
      })
  }
  function backend() {
    if (cached && Date.now() < expires) return cached
    expires = Date.now() + 30000
    cached = raw('whoami').then(function (identity) {
      if (typeof identity.openid !== 'string' || !identity.openid) throw new Error('无法获取微信身份，请重新进入小程序')
      return identity
    }).catch(function (err) { cached = null; throw err })
    return cached
  }
  async function call(action, data) {
    data = data || {}
    var name = action === 'create' || action === 'updateGroupName' ? data.name : action === 'updateMember' && data.field === 'nickname' ? data.value : undefined
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 10)) throw new Error('名字需为1至10个字符')
    if (action === 'updateMember' && data.field === 'color') {
      if (typeof data.value !== 'string' || !/^#[0-9a-f]{6}$/i.test(data.value)) throw new Error('颜色不合法')
      data = Object.assign({}, data, { value: data.value.toUpperCase() })
    }
    var identity = await backend()
    if (action === 'whoami') return identity
    var result
    if (identity.apiVersion === 2) result = await raw(action, data)
    else {
      if (!legacy) legacy = createLegacyClient(runtime, raw)
      result = await legacy.call(action, data || {}, identity.openid)
    }
    if (result && (result.group || result.groups)) result.openid = identity.openid
    return result
  }
  return { call: call }
}
module.exports = { createClient: createClient }
