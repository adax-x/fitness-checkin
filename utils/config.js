// 云开发的对外配置集中在这里。
// 本文件会进入公开仓库，只允许放“见光也无害”的标识；
// AppSecret、私钥、口令、token 一律不要写进这里或任何源码文件。
const CLOUD_ENV = 'cloud1-d8gmbolhf2d9db236'

function getCloudEnv() {
  if (!CLOUD_ENV || CLOUD_ENV === 'your-env-id') {
    console.error('请先在 utils/config.js 里填写你的云开发环境 ID：云开发控制台 → 设置 → 环境 ID')
  }
  return CLOUD_ENV
}

module.exports = {
  CLOUD_ENV,
  getCloudEnv,
}
