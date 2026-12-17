# Codex Profiles

在 macOS 上用一个 Raycast 面板管理多个 Codex 登录。切换后继续使用同一个本地目录里的 Skills、MCP、Memory 和会话记录。只需 Raycast 和支持文件登录的 Codex 桌面端，**无需单独安装 Node.js、Codex CLI 或其他账号管理工具**。

[下载 Codex-Profiles.zip（已编译）](https://github.com/Rachel-hw/codex-account-switcher/releases/latest/download/Codex-Profiles.zip) · [版本记录和校验文件](https://github.com/Rachel-hw/codex-account-switcher/releases) · [构建状态](https://github.com/Rachel-hw/codex-account-switcher/actions/workflows/release.yml)

> 请选择 **Codex-Profiles.zip**。GitHub 的 Source code 是源码包，公开版 Raycast 2.17.1 无法直接导入 `.rayext`。

## 第一次使用

1. 安装 [Raycast](https://www.raycast.com/) 和 [Codex 桌面端](https://chatgpt.com/codex)，将桌面端放入「应用程序」。在桌面端用第一个 ChatGPT 账号登录。
2. 解压上方的 **Codex-Profiles.zip**，把 **Codex Profiles** 文件夹放到方便保留的位置。
3. 打开 Raycast，搜索 **Import Extension**，选择刚解压的 **Codex Profiles** 文件夹。该文件夹里应直接包含 `package.json` 和 `manage-accounts.js`。若找不到导入命令，请先登录 Raycast 并更新到最新版本。
4. 在 Raycast 搜索 **Manage Codex Accounts**。选中「登记当前账号」，按回车取名，例如「个人」。按 **⌘N** 添加「工作」，在浏览器中选择另一个账号，登录完成前保持面板打开。如果浏览器登录失败，回到面板选择「取消登录」即可重试。添加后仍使用第一个账号。
5. 要切换时，先等任务结束，按 **⌘Q** 完全退出 Codex 桌面端。打开管理面板，选中「其他账号」中的目标，按回车。插件确认切换成功后会重新打开桌面端。

只在自己有权共用本机资料的账号之间切换。云端权限和连接器授权仍由各账号决定。插件不会强退应用。若提示有进程，检查 VS Code 中的 Codex 和终端会话，关闭后重试。

## 账号与额度

列表优先显示本地预览，再核对身份和异步刷新额度。按 **⌘R** 手动刷新。额度窗口、套餐和重置卡取决于上游返回的数据。插件只查看重置卡，不兑换。

当前和备用账号的额度分别在后台查询，无需先切换。备用账号使用桌面端自带的 Codex 在临时目录中建立内存会话，仅通过标准输入传入访问令牌，不替换桌面端登录，也不更新备用登录。若访问令牌已过期，切换到该账号更新登录后再刷新。个别查询失败时保留该账号上次成功读取的快照。账号预览最长保留 24 小时，未过期的额度可复用 60 秒。到达重置时间后显示待刷新。

## 用量统计

在 **Manage Codex Accounts** 选中账号后按 **⌘U** 查看 Token 用量。只在进入详情时通过 `account/usage/read` 查询，按账号缓存 30 分钟，详情内按 **⌘R** 可重新读取。近 7 天和近 30 天包含今天，按本机日历匹配官方返回的日期。缺失日显示「未上报」，合计旁显示实际有读数的天数。插件不扫描会话日志。

## 每周自动激活

在管理面板的 **账号设置 → 自动激活所有账号** 按回车确认，再到 Raycast 设置的 Extensions 中确认 **Check Weekly Activation** 的 **Background Refresh** 已启用。总开关默认关闭，覆盖现有和以后添加的账号。旧版单账号授权不会自动开启总开关。

- 每个账号分别记录自己的周重置时间、已用比例和上次激活时间。首次读到有效额度只记录基线。选中总开关可以查看上次后台运行、预计下次后台查询和各账号状态。
- 开启后，Raycast 计划每 4 小时直接联网查询所有账号的额度，最多同时查两个。账号到期不会额外唤醒插件。面板实际刷新额度时也会检查，按 **⌘R** 可立即刷新，不会推迟下一轮后台检查。休眠和 Raycast 调度可能延迟检查。关闭总开关后，后台命令直接退出。
- 每个账号只在自己的重置时间已到且周已用为零，或周已用从正数提前归零时进入复核。其他账号到期不会触发它发送消息。连续两次剩余 100% 时，单凭日期变化不会提前发送。百分比可能取整，无法识别所有微量使用或两次查询间已被使用的提前重置。
- 通过 Codex 的 `account/rateLimits/read` 复核，若已出现用量则跳过。符合条件时，在隔离的临时只读会话里用 `thread/start` 和 `turn/start` 发送一条要求回复 OK 的真实消息，**会消耗额度**。收到 `turn/completed` 后再读下一次重置时间。服务端决定周期，消息完成不保证周窗口已变化。
- 发送前保存防重复标记。结果不明时暂停该账号，发送前检查连续失败三次也会暂停该账号。查询失败的账号会在下次查询时重试，不额外安排轮询。核对登录与额度后可关闭再开启总开关，为所有账号重新建立基线。插件不会兑换重置卡、购买额度或切换桌面端账号。

## 从旧版升级

插件始终使用桌面端自带的 Codex。之前在独立模式登记的账号可继续使用。原先由 OpenCodex 保存的备用登录不会自动迁移，请登记桌面端当前登录，再按 **⌘N** 逐个添加其他账号。避免让多个账号管理器同时修改同一份登录文件。

## 独立模式的权限与兼容性

- 支持默认 `~/.codex` 目录和文件型 ChatGPT 登录。仅支持含有可验证签名的 Codex 可执行文件的桌面端。使用系统钥匙串作为 Codex 凭证存储、API Key 登录、自定义模型服务或强制企业配置时，请保留原有设置，勿为插件绕过组织限制。
- 登记时读取 `~/.codex/auth.json`。新增账号使用独立的临时目录和官方浏览器登录。切换前将当前登录备份到 [Raycast 的本地加密存储](https://developers.raycast.com/api-reference/storage)，复核身份和进程后原子替换登录文件。**备用登录包含敏感凭证**。不要分享登录文件或把它放入 Git。插件不启动代理服务，不更改模型路由，不将凭证发送给插件作者。
- 在 **⌘K → 清除全部账号登记** 中移除插件保存的备用登录和额度快照。该操作保留桌面端当前登录，不撤销服务端会话。清理或卸载插件后可能需要重新登记。桌面端在外部换号后，请登录回已登记账号，或清除登记再重新添加。
- 使用桌面端随附的 `codex app-server`，通过标准输入输出调用 `account/login/start` 和 `account/rateLimits/read`。备用账号查询依赖实验性的 `chatgptAuthTokens` 支持。若无法打开浏览器或获取额度，请更新桌面端。未提供的额度不会被显示成 100%。

## Quick start

On macOS, sign in to the Codex desktop app with ChatGPT. Install Raycast and unzip [Codex-Profiles.zip](https://github.com/Rachel-hw/codex-account-switcher/releases/latest/download/Codex-Profiles.zip). In Raycast, run **Import Extension** and select the extracted **Codex Profiles** folder containing `package.json` and `manage-accounts.js`. Run **Manage Codex Accounts**, press Return to name your current login, then press **⌘N** to add another account in the browser. Quit the desktop app with **⌘Q** before switching. The interface is in Chinese.

Standalone mode requires file-based login and uses the bundled Codex executable. It replaces the active login file on switch and keeps backup credentials in Raycast's local encrypted storage. Only switch between accounts allowed to share local data. If you used a different account manager, register your current login and add additional accounts again.

## 开发

使用 Node.js 22.22.2 和 npm。在 macOS 上运行以下命令。

```sh
npm ci
npm run typecheck
npm test
npm run dev
```

运行 `npm run bundle` 会在 `dist/` 中生成可供 Raycast 导入的 `Codex-Profiles.zip`、兼容旧下载链接的 `.rayext` 和各自的 SHA-256 校验文件。打包脚本移除含本地路径的调试映射文件，并检查压缩包、命令入口、图标和版本。

## 发布

GitHub Actions 在面向 `main` 的拉取请求、推送到 `main` 以及推送 `v*` 标签时执行测试与打包。只有版本标签与 `package.json` 一致时才发布 GitHub Release。安装包和校验文件直接来自通过测试的构建产物。

发布下一个补丁版本时，从已通过检查的干净 `main` 分支执行以下命令。确保本地没有其他待推送提交。

```sh
npm version patch -m "chore: release %s"
git push --atomic origin main "v$(node -p 'require("./package.json").version')"
```

构建任务只有仓库读取权限。发布任务使用 GitHub 自动提供的 `GITHUB_TOKEN`，无需配置个人令牌。发布范围为本仓库的 GitHub Releases。
