# Codex Profiles

在 macOS 上用一个 Raycast 面板管理多个 Codex 登录。切换后继续使用同一个本地目录里的 Skills、MCP、Memory 和会话记录。新用户只需 Raycast 和支持文件登录的 Codex 桌面端，**无需单独安装 OpenCodex、Node.js 或 Codex CLI**。

[下载 Codex-Profiles.zip（已编译）](https://github.com/Rachel-hw/codex-account-switcher/releases/latest/download/Codex-Profiles.zip) · [版本记录和校验文件](https://github.com/Rachel-hw/codex-account-switcher/releases) · [构建状态](https://github.com/Rachel-hw/codex-account-switcher/actions/workflows/release.yml)

> 从 v0.0.2 起支持独立模式。请选择 **Codex-Profiles.zip**。GitHub 的 Source code 是源码包，公开版 Raycast 2.17.1 无法直接导入 `.rayext`。

## 第一次使用

1. 安装 [Raycast](https://www.raycast.com/) 和 [Codex 桌面端](https://chatgpt.com/codex)，将桌面端放入「应用程序」。在桌面端用第一个 ChatGPT 账号登录。
2. 解压上方的 **Codex-Profiles.zip**，把 **Codex Profiles** 文件夹放到方便保留的位置。
3. 打开 Raycast，搜索 **Import Extension**，选择刚解压的 **Codex Profiles** 文件夹。该文件夹里应直接包含 `package.json` 和 `manage-accounts.js`。若找不到导入命令，请先登录 Raycast 并更新到最新版本。
4. 在 Raycast 搜索 **Manage Codex Accounts**。选中「登记当前账号」，按回车取名，例如「个人」。按 **⌘N** 添加「工作」，在浏览器中选择另一个账号，登录完成前保持面板打开。添加后仍使用第一个账号。
5. 要切换时，先等任务结束，按 **⌘Q** 完全退出 Codex 桌面端。打开管理面板，选中「其他账号」中的目标，按回车。插件确认切换成功后会重新打开桌面端。

只在自己有权共用本机资料的账号之间切换。云端权限和连接器授权仍由各账号决定。插件不会强退应用。若提示有进程，检查 VS Code 中的 Codex 和终端会话，关闭后重试。

## 账号与额度

列表优先显示本地预览，再核对身份和异步刷新额度。按 **⌘R** 手动刷新。额度窗口、套餐和重置卡取决于上游返回的数据。插件只查看重置卡，不兑换。

| | 独立模式 | 已配置 OpenCodex |
| --- | --- | --- |
| 自动选择 | 没有 OpenCodex 配置，也未指定 ocx 路径 | 存在 `~/.opencodex/config.json` 或手动指定了 ocx |
| 登录管理 | 桌面端自带的 Codex 和 Raycast 本地加密存储 | 沿用 OpenCodex Native Main Profiles |
| 当前账号 | 通过 Codex 查询额度、重置时间和可用重置卡 | 查询 OpenCodex 面板 |
| 其他账号 | 显示上次使用时的快照，首次切换后才有数据 | 优先匹配账号池，缺少匹配时显示快照 |

账号预览最长保留 24 小时。面板读数在身份未变化时可复用 60 秒。到达重置时间后显示待刷新。两个模式独立管理登录，不迁移凭证，不能交替使用两个管理器修改同一个登录文件。

## 独立模式的权限与兼容性

- 支持默认 `~/.codex` 目录和文件型 ChatGPT 登录。仅支持含有可验证签名的 Codex 可执行文件的桌面端。使用系统钥匙串作为 Codex 凭证存储、API Key 登录、自定义模型服务或强制企业配置时，请保留原有设置，勿为插件绕过组织限制。
- 登记时读取 `~/.codex/auth.json`。新增账号使用独立的临时目录和官方浏览器登录。切换前将当前登录备份到 [Raycast 的本地加密存储](https://developers.raycast.com/api-reference/storage)，复核身份和进程后原子替换登录文件。**备用登录包含敏感凭证**。不要分享登录文件或把它放入 Git。插件不启动 OpenCodex 服务，不配置代理，不将凭证发送给插件作者。
- 在 **⌘K → 清除独立模式的全部登记** 中移除插件保存的备用登录和额度快照。该操作保留桌面端当前登录，不撤销服务端会话。清理或卸载插件后可能需要重新登记。桌面端在外部换号后，请登录回已登记账号，或清除登记再重新添加。
- 使用桌面端随附的 `codex app-server`，通过标准输入输出调用 `account/login/start` 和 `account/rateLimits/read`。若无法打开浏览器或获取额度，请更新桌面端。未提供的额度不会被显示成 100%。

## 已有 OpenCodex 的用户

保持 [OpenCodex](https://opencodex.me/zh-cn/reference/cli/providers-accounts/) 后台可用，在 Route 中关闭 Codex 集成。即使选择 Direct，也仍需关闭集成。若存在多个 ocx 安装，可在插件设置中指定可执行文件。配置异常或后台不可用时会提示并停止，不会自动切换到独立模式。

此模式由 OpenCodex 管理登录，插件仅通过 `ocx account main` 操作账号。面板信息通过 `ocx account list openai --quota --json` 获取，手动刷新增加 `--refresh`。本地管理接口包括 `GET /api/codex-auth/accounts`、`GET /api/codex-auth/active`、`GET /api/codex-auth/reset-credits?accountId=…`、`GET /api/native-main-profiles` 和 `POST /api/native-main-profiles/switch`。

核对「OpenCodex 面板 · 未关联」中的脱敏邮箱和套餐后，可通过 **⌘K → 关联到原生账号** 指定额度归属。用「解除额度关联」可撤销。关联仅影响展示，账号池中的记录不能直接作为切换目标。

## Quick start

On macOS, sign in to the Codex desktop app with ChatGPT. Install Raycast and unzip [Codex-Profiles.zip](https://github.com/Rachel-hw/codex-account-switcher/releases/latest/download/Codex-Profiles.zip). In Raycast, run **Import Extension** and select the extracted **Codex Profiles** folder containing `package.json` and `manage-accounts.js`. Run **Manage Codex Accounts**, press Return to name your current login, then press **⌘N** to add another account in the browser. Quit the desktop app with **⌘Q** before switching. The interface is in Chinese.

Standalone mode requires file-based login and uses the bundled Codex executable. It replaces the active login file on switch and keeps backup credentials in Raycast's local encrypted storage. Only switch between accounts allowed to share local data. Existing OpenCodex setups use their original account manager with Codex routing disabled.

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
