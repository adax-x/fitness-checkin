# 版本备份与回溯

Git 记录的是提交时的代码快照。保存文件不会自动生成 Git 版本，每完成一项修改或发布前运行一次备份。

在项目目录打开 PowerShell：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup.ps1 -Message "修复小组加入逻辑"
```

脚本会提交所有未忽略的改动（包括删除文件），然后推送当前分支到 GitHub。提交前可用 `git diff` 检查内容，不要把密码、令牌或私钥写入源码。

没有网络时先保存到本地：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup.ps1 -Message "保存当前进度" -LocalOnly
```

恢复网络后重新运行正常备份命令即可上传已有提交。

## 查看与恢复

```powershell
git log --oneline --decorate -20
git show <提交编号>
git diff <旧提交编号> HEAD
```

需要在旧版本基础上继续工作时，先备份当前改动，再新建恢复分支，保留原分支和历史：

```powershell
git switch -c codex/restore-version <提交编号>
```

撤销某次已提交修改并保留撤销记录：

```powershell
git revert <提交编号>
git push
```

正式发布前可以打标签（版本号必须唯一）：

```powershell
git tag -a v1.0.0 -m "首个发布版本"
git push origin v1.0.0
```

GitHub 备份源码，不包含微信云数据库、云存储文件和已部署的云函数状态。恢复源码后，云函数仍需通过微信开发者工具重新部署。
