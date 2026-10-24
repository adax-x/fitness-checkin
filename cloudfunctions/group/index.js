const cloud = require('wx-server-sdk')
const { createService } = require('./service')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const service = createService(cloud.database({ throwOnNotFound: false }), cloud)
exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) throw new Error('请通过微信小程序调用')
  return service(event, OPENID)
}
