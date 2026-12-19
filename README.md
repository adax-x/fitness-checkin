# 健身打卡

一个用微信小程序原生框架 + 云开发实现的健身打卡工具：个人按天记录训练部位，几个人可以组成小组，在同一张日历上看彼此的打卡。

## 功能

### 个人打卡

- 点日历上的任意一天打卡或取消，一天可以多选训练部位（最多 3 个）
- 顶部统计累计天数、所选月、本周、连续天数
- 部位统计：按月或全年看每个部位练了多少次
- 部位可自定义：添加、删除、长按拖动排序
- 主题色：薄荷、樱花、橙汽、天空、香芋 5 种预设，也可以用 Canvas 2D 色轮自选任意颜色
- 月视图与年视图，支持手势滑动切换
- 打卡记录存在云端，换设备用同一微信登录即可恢复；主题与部位设置存本机

### 小组

- 创建小组，或用 6 位邀请码加入；一个小组最多 6 人，一个人最多加入 6 个小组
- 成员可以设置头像、昵称和专属颜色，同组内颜色不可重复
- 小组日历按成员颜色分色：3 人时按 120° 扇形分区，4 人时按四象限分区
- 本月打卡天数最多的成员在头像上显示 👑
- 加入小组时可以选择是否把入组前的历史打卡分享给小组
- 创建者可以解散小组，其他成员可以退出；退出或解散都不影响各自的个人打卡记录

## 技术栈

| 部分 | 选型 |
| --- | --- |
| 客户端 | 微信小程序原生框架（WXML / WXSS / JavaScript），无第三方 UI 库 |
| 后端 | 微信云开发云函数，Node.js 18 及以上，`wx-server-sdk` 4.0.2 |
| 数据 | 云数据库（事务写入）、云存储（头像） |
| 测试 | Node.js 内置 `node:test` + 自建内存假数据库，无测试依赖 |

## 目录结构

```
├── app.js / app.json / app.wxss     # 小程序入口、页面注册（两个 tab：打卡 / 小组）、全局样式
├── pages/
│   ├── index/                       # 打卡页：日历、统计、部位管理、主题与色轮
│   └── group/                       # 小组页：成员、邀请码、小组日历、打卡王
├── components/color-wheel/          # Canvas 2D 取色轮组件
├── cloudfunctions/group/            # 唯一的云函数：index.js 入口 + service.js 业务逻辑
├── utils/
│   ├── config.js                    # 云环境 ID（唯一需要改的配置）
│   ├── client.js / api.js           # 前端调用封装与错误提示
│   ├── legacy-client.js             # 旧版云函数的兼容层
│   └── calendar-layout.js / group-calendar.js / date.js / color.js / parts.js
├── tests/                           # 服务端、页面逻辑、兼容层测试 + 内存假数据库
├── scripts/                         # check.js 语法校验、backup.ps1 备份脚本
├── database.rules.json              # 五个集合的安全规则清单
├── DEPLOYMENT.md                    # 部署步骤、数据行为、索引与依赖审计记录
└── VERSIONING.md                    # 版本备份与回溯方法
```

## 快速开始

### 1. 准备环境

- 微信开发者工具（稳定版即可）
- 一个已开通云开发的小程序账号

### 2. 导入项目

```powershell
git clone https://github.com/adax-x/fitness-checkin.git
```

用微信开发者工具选择“导入项目”，目录指向仓库根目录，AppID 填你自己的小程序 AppID（仓库里的 `project.config.json` 是原作者的小程序，换掉后才会部署到你自己的账号下）。

### 3. 填云环境 ID

打开 `utils/config.js`，把 `CLOUD_ENV` 改成你的云开发环境 ID（云开发控制台 → 设置 → 环境 ID）。这是整个项目唯一必须修改的配置。

### 4. 创建数据库集合

在云开发控制台新建这 5 个集合，即使暂时没有数据也要建：

`checkins`、`groups`、`group_checkins`、`fitness_state`、`invite_codes`

然后把这 5 个集合的安全规则都设成：

```json
{ "read": false, "write": false }
```

`database.rules.json` 只是规则清单，不会自动生效，需要在控制台逐项设置。客户端一律不直连数据库，读写全部走云函数。

### 5. 部署云函数

右键 `cloudfunctions/group` → “上传并部署：云端安装依赖”。`service.js` 必须一起上传，否则云函数会找不到模块。建议运行环境选 Node.js 18 或以上，超时设为 60 秒。

### 6. 运行

在开发者工具里编译预览即可。索引配置、真机检查清单和多环境切换流程见 [DEPLOYMENT.md](DEPLOYMENT.md)。

## 数据与权限设计

- 客户端没有任何数据库读写权限，所有请求都发给 `group` 云函数
- 云函数只信任 `cloud.getWXContext().OPENID`，入参里带的身份一律不作为凭据
- 个人打卡文档 ID 由 `openid + 日期` 哈希固定，重复请求不会插入重复记录
- 涉及并发和一致性的操作（创建、加入、改资料、导入历史）走数据库事务
- 头像存云存储，只有小组成员能换取临时访问地址
- 重置数据是逻辑清空：写入 `fitness_state.resetAt`，让该用户此前的记录全部失效，旧文档仍保留在库里

因此，即使云环境 ID 被公开，外部也读不到任何打卡记录——既没有直读权限，也没有可以伪造身份的入口。

## 云函数接口

云函数只有一个入口 `group`，通过 `action` 字段分发。`whoami` 返回的身份里带 `apiVersion: 2`，前端据此判断是否启用新版接口。

| action | 说明 |
| --- | --- |
| `whoami` | 返回当前微信身份与接口版本 |
| `listPersonal` | 读取本人打卡记录与重置状态 |
| `setCheckin` | 打卡 / 取消某一天，可带训练部位 |
| `resetPersonal` | 重置本人全部打卡（逻辑清空） |
| `syncCheckin` | 旧客户端过渡用的同步确认接口 |
| `create` | 创建小组 |
| `join` / `joinByCode` | 按小组 ID 或 6 位邀请码加入 |
| `myGroups` | 列出本人所在的小组 |
| `ensureInviteCode` | 为小组生成或补齐邀请码 |
| `updateGroupName` | 修改小组名称 |
| `updateMember` | 修改成员昵称、头像、颜色 |
| `importHistory` | 把入组前的历史打卡分享给小组 |
| `listCheckins` | 读取小组某段时间的打卡 |
| `getGroupAvatars` | 为小组成员头像换取临时地址 |
| `leaveGroup` | 退出小组；创建者且仅剩自己时即解散 |

## 测试与检查

```powershell
npm.cmd test        # 服务端、页面逻辑、兼容层三组回归测试
npm.cmd run check   # 遍历所有 JS / JSON，做语法与格式校验
```

测试用自建的内存假数据库模拟云数据库的查询与事务，不需要连真实云环境。

## 已知限制

- 兼容层还在：旧版客户端配旧版云函数时会走 `utils/legacy-client.js`，只有 `whoami` 返回 `apiVersion: 2` 才启用新接口；旧云函数不具备事务和权限校验
- `wx-server-sdk` 4.0.2 的传递依赖有 6 项 npm audit 告警（5 项高危、1 项中危）；官方建议的修复会把 SDK 降到不兼容的 2.5.3，因此暂未升级，详见 `DEPLOYMENT.md` 的依赖审计记录
- 重置是逻辑清空，不是物理删除；如需彻底清理旧文档，要另写迁移脚本
- 小组按最多 6 人、每人最多 6 组设计，扩容需要同步调整云函数里的上限与分色规则

## 许可证

[MIT](LICENSE)
