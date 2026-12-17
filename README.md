# Codex Account Switcher

这个 macOS Raycast 扩展用 OpenCodex 管理同一台 Mac 上的多个原生 Codex 登录。沿用现有账号、Skills、MCP 配置和本地记忆目录。若这些账号无权访问同一批资料，请使用独立环境。

[下载最新版 .rayext](https://github.com/Rachel-hw/codex-account-switcher/releases/latest/download/codex-account-switcher.rayext) · [版本记录](https://github.com/Rachel-hw/codex-account-switcher/releases) · [构建状态](https://github.com/Rachel-hw/codex-account-switcher/actions/workflows/release.yml)

## 安装

1. 准备 [Raycast](https://www.raycast.com/) 和支持 Native Main Profiles 的 [OpenCodex](https://opencodex.me/zh-cn/reference/cli/providers-accounts/)。先登录 Codex 桌面端，并在 OpenCodex 的 Route 中关闭 Codex 集成，保持后台服务运行。
2. 从 Releases 下载 `codex-account-switcher.rayext`，双击导入 Raycast。若需要检查下载完整性，将同一版本的 `.sha256` 文件一并下载，在下载目录执行 `shasum -a 256 -c codex-account-switcher.rayext.sha256`。
3. 在 Raycast 中搜索 **Manage Codex Accounts**，按需绑定快捷键。

## 使用

- 在 Raycast 中运行 **Manage Codex Accounts** 查看账号详情。按 **⌘N** 添加自定义名称的账号。首次登记会使用当前登录，之后会打开浏览器登录新账号，原账号保持使用中。OpenCodex 2.100.27 的原生登录上限为 32 个。
- 选中账号后，右侧显示脱敏邮箱、套餐、周剩余额度、重置时间和倒计时、可用重置卡和到期时间。有短期或月度窗口时会一并列出。按 **⌘R** 请求刷新。插件仅查询重置卡。
- 等任务结束，按 **⌘Q** 退出 ChatGPT 桌面端。在 **Manage Codex Accounts** 的「其他账号」中选中目标，按回车切换。检测到客户端进程或检查失败时停止，不会强退。VS Code 也可能运行 Codex 进程。
- 切换成功并复核账号、路由后，插件会打开 `/Applications/ChatGPT.app`。提示结果未确认时先刷新管理页。若本机没有命令，双击随附的 `.rayext` 安装包。已安装开发版时无需重复导入。

## 打开列表与刷新

管理面板优先显示本地账号预览，最多保留 24 小时，只含原生账号 ID、名称和上次登录状态。打开后先展示预览，同时向 OpenCodex 核对列表。没有预览时，账号查询返回即可选取，额度和重置卡在后台分批填入。切换前仍会重新检查进程、路由、当前身份和目标账号。

账号及登录状态未改变时，60 秒内可复用最近一次成功查询的面板数据。额度已到重置时间、重置卡到期或按下 **⌘R** 时会重新查询。更早的历史读数仍标注为本地快照。

## 额度的归属

原生登录列表与面板账号池是两组记录。当前登录使用面板的原生主账号记录。插件在 Raycast 本地存储中保存脱敏额度快照、读取时间和不透明的账号标识，不保存登录令牌或重置卡 ID。备用账号优先按已观察到的账号标识匹配面板，缺少实时来源时显示带时间的本地快照。已到重置时间的额度会标记为待刷新。读取时间表示插件取得面板数据的时间，面板本身可能使用缓存。

若新账号尚无额度记录，可在该账号登录后重新打开管理页刷新。也可核对「OpenCodex 面板 · 未关联」中的脱敏邮箱和套餐，确认身份后用 **⌘K → 关联到原生账号**。在原生账号上用 **⌘K → 解除额度关联** 撤销手动关联。关联只影响本机展示，账号登录后以当前身份为准。面板记录本身不能作为切换目标。

## 配置与排查

- 保持 OpenCodex 后台可用并在 Route 中关闭 Codex 集成。扩展检查全局路由配置和默认目录，不更改路由、不启动代理、不直接读写 auth.json。检查范围不包括所有项目级设置、系统代理或网络流量。
- 使用文件型 Codex 登录存储。OpenCodex 负责凭证管理。若自动发现失败，可在扩展设置中指定 `command -v ocx` 返回的文件。
- 本地共享目录不会同步账号权益、云端权限或连接器授权。
- 原生登录经 `ocx account main` 管理。面板信息通过 `ocx account list openai --quota --json` 获取，手动刷新增加 `--refresh`。本地管理接口为 `GET /api/codex-auth/accounts`、`GET /api/codex-auth/active` 和 `GET /api/codex-auth/reset-credits?accountId=…`。原生账号列表来自 `GET /api/native-main-profiles`，切换使用 `POST /api/native-main-profiles/switch`。

## 开发

使用 Node.js 22.22.2 和 npm。在 macOS 上运行以下命令。

```sh
npm ci
npm run typecheck
npm test
npm run dev
```

运行 `npm run bundle` 会在 `dist/` 中生成安装包和 SHA-256 校验文件。打包脚本移除含本地路径的调试映射文件，并检查压缩包、命令入口、图标和版本。

## 发布

GitHub Actions 在面向 `main` 的拉取请求、推送到 `main` 以及推送 `v*` 标签时执行测试与打包。只有版本标签与 `package.json` 一致时才发布 GitHub Release。安装包和校验文件直接来自通过测试的构建产物。

发布下一个补丁版本时，从已通过检查的干净 `main` 分支执行以下命令。确保本地没有其他待推送提交。

```sh
npm version patch -m "chore: release %s"
git push --atomic origin main "v$(node -p 'require("./package.json").version')"
```

构建任务只有仓库读取权限。发布任务使用 GitHub 自动提供的 `GITHUB_TOKEN`，无需配置个人令牌。发布范围为本仓库的 GitHub Releases。
