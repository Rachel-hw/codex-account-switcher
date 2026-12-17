import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { access, lstat, mkdir, readFile, readdir, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { parse } from "smol-toml";
import { Host, Notice, validateList } from "./operations";

const run = promisify(execFile);
const home = homedir();
export const codex = join(home, ".codex");
const ocxHome = join(home, ".opencodex");

export function processNames(output: string) {
  const found = new Set<string>();
  const rows = output
    .split("\n")
    .map((s) => s.match(/^\s*(\d+)\s+(.+?)\s*$/))
    .filter(Boolean);
  if (!rows.some((m) => m![1] === "1")) throw new Notice("无法确认进程状态，未切换");
  for (const row of rows) {
    const file = row![2];
    const name = basename(file).toLowerCase();
    if (name === "chatgpt" || (name === "codex" && /\/(ChatGPT|Codex)\.app\//i.test(file)))
      found.add("Codex 桌面端 (⌘Q)");
    else if (name === "codex")
      found.add(
        /\.vscode|Visual Studio Code/.test(file)
          ? "VS Code 的 Codex 进程"
          : "Codex 进程 (PID " + row![1] + ")",
      );
  }
  return [...found];
}
export async function processes() {
  try {
    const { stdout } = await run("/bin/ps", ["-axww", "-o", "pid=,comm="], {
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return processNames(stdout);
  } catch {
    throw new Notice("无法确认进程状态，未切换");
  }
}

export function checkRoute(ocxConfig: string, codexConfig: string) {
  // Direct 仍是代理内的账号选择模式。必须关闭整个 Codex 集成。
  if (JSON.parse(ocxConfig)?.clientIntegrations?.codex !== false)
    throw new Notice("请先在 OpenCodex 的 Route 中关闭 Codex 集成");
  checkCodexConfig(codexConfig);
}
function checkCodexConfig(codexConfig: string) {
  const config = parse(codexConfig);
  if ((config.cli_auth_credentials_store ?? "file") !== "file")
    throw new Notice("账号切换仅支持 file 凭证存储");
  const profiles = config.profiles as Record<string, Record<string, unknown>> | undefined;
  const profile = typeof config.profile === "string" ? profiles?.[config.profile] : undefined;
  for (const layer of [config, profile]) {
    if (
      layer &&
      ((layer.model_provider ?? "openai") !== "openai" ||
        layer.openai_base_url !== undefined ||
        layer.chatgpt_base_url !== undefined ||
        (layer.model_providers as Record<string, unknown>)?.openai)
    )
      throw new Notice("Codex 存在自定义服务地址或模型提供方，已停止");
  }
}
export async function mode(preferred?: string) {
  if (preferred) return "ocx";
  try {
    await lstat(join(ocxHome, "config.json"));
    return "ocx";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "local";
    throw new Notice("无法核对 OpenCodex 配置，已停止");
  }
}

export async function guard(local = false) {
  try {
    if (
      process.env.OPENAI_BASE_URL ||
      process.env.CHATGPT_BASE_URL ||
      process.env.CODEX_CLI_PATH?.includes("opencodex") ||
      (process.env.CODEX_HOME && process.env.CODEX_HOME !== codex) ||
      (process.env.OPENCODEX_HOME && process.env.OPENCODEX_HOME !== ocxHome)
    )
      throw new Notice("检测到非默认的 Codex 环境，请检查目录和路由");
    const config = await readFile(join(codex, "config.toml"), "utf8").catch((e) => {
      if (e.code === "ENOENT") return "";
      throw e;
    });
    if (local) {
      if ((await mode()) !== "local") throw new Notice("检测到 OpenCodex 配置变化，请重新打开插件");
      checkCodexConfig(config);
    } else checkRoute(await readFile(join(ocxHome, "config.json"), "utf8"), config);
  } catch (e) {
    if (e instanceof Notice) throw e;
    throw new Notice("无法核对本地路由配置，已停止");
  }
}

async function executable(file: string) {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
const appDirs = ["/Applications", join(home, "Applications")];
export async function desktop() {
  for (const dir of appDirs) {
    for (const app of ["Codex.app", "ChatGPT.app"]) {
      const bundle = join(dir, app);
      for (const file of ["codex-cli/CodexCLI.app/Contents/MacOS/codex", "codex", "codex-cli/bin/codex"]) {
        const binary = join(bundle, "Contents/Resources", file);
        if (await executable(binary)) return { bundle, binary };
      }
    }
  }
  throw new Notice("请安装或更新 Codex 桌面端，移至「应用程序」并登录");
}
export async function signedBinary() {
  const { binary } = await desktop();
  try {
    await run(
      "/usr/bin/codesign",
      ["-v", '-R=anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"', binary],
      { timeout: 10000 },
    );
  } catch {
    throw new Notice("无法验证官方 Codex 签名，请更新桌面端");
  }
  return binary;
}

export async function launch() {
  const bundle = await desktop().then(
    (d) => d.bundle,
    () => "/Applications/ChatGPT.app",
  );
  await run("/usr/bin/open", [bundle], { timeout: 8000 });
}
async function locate(preferred?: string) {
  if (preferred) {
    if (isAbsolute(preferred) && basename(preferred) === "ocx" && (await executable(preferred)))
      return preferred;
    throw new Notice("请在插件设置中选择有效的 ocx 文件");
  }
  // Raycast 不加载交互式 zsh 配置，NVM 的 ocx 需要同目录下的 node。
  const nvm = join(home, ".nvm/versions/node");
  const dirs = (await readdir(nvm).catch(() => [] as string[])).filter((d) => /^v\d+\.\d+\.\d+$/.test(d));
  const candidates = [
    ...appDirs.map((dir) => join(dir, "OpenCodex.app/Contents/MacOS/ocx")),
    "/opt/homebrew/bin/ocx",
    "/usr/local/bin/ocx",
    join(home, ".local/bin/ocx"),
    ...dirs.map((d) => join(nvm, d, "bin/ocx")),
  ];
  const found = [];
  for (const path of candidates) if (await executable(path)) found.push(path);
  if (found.length !== 1) throw new Notice("请在插件设置中指定 ocx 路径");
  return found[0];
}

async function command(preferred: string | undefined, args: string[]) {
  const file = await locate(preferred);
  const add = args[0] === "main" && args[1] === "add";
  const path = [
    dirname(file),
    join(home, ".local/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ].join(":");
  let stdout: string;
  try {
    // 只调用原生登录和只读额度命令，不执行 shell、代理启动或自动恢复命令。
    ({ stdout } = await run(file, ["account", ...args], {
      env: { ...process.env, PATH: path, CODEX_HOME: codex, OPENCODEX_HOME: ocxHome },
      timeout: args[0] !== "main" ? 20000 : args[1] === "list" ? 15000 : 0,
      maxBuffer: 1024 * 1024,
    }));
  } catch (e) {
    // 登录命令输出可能包含授权 URL，不将原始输出传给界面或日志。
    const stderr = String((e as { stderr?: string }).stderr || "");
    if (/Proxy not reachable|connection refused/i.test(stderr))
      throw new Notice("OpenCodex 后台不可用，请检查后台并保持 Codex 路由关闭");
    if (/detected native Codex process|Close Codex App/i.test(stderr))
      throw new Notice("还有 Codex 进程，请退出后再试，未切换");
    if (/exact original login was restored/i.test(stderr))
      throw new Notice("切换失败，OpenCodex 已恢复原账号");
    if (/already registered|same account|duplicate|already exists/i.test(stderr))
      throw new Notice("请确认浏览器中选择了另一个账号");
    if (/recover/i.test(stderr)) throw new Notice("OpenCodex 提示需要恢复，请先检查 ocx account main doctor");
    throw new Notice(
      args[1] === "switch"
        ? "切换结果未确认，请先检查账号状态"
        : "OpenCodex 操作失败，请检查后台、登录状态和钥匙串权限",
    );
  }
  if (add) return;
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Notice("OpenCodex 返回内容不完整，请检查账号状态");
  }
}

export function createHost(preferred?: string): Host {
  const call = (...args: string[]) => command(preferred, ["main", ...args]);
  return {
    guard,
    processes,
    async list() {
      return validateList(await call("list", "--json"), codex);
    },
    async switchTo(id) {
      const result = await call("switch", id, "--yes", "--json");
      if (!result?.ok || result.effectiveCodexHome !== codex || result.activeProfile?.id !== id)
        throw new Notice("切换结果未确认，请先检查账号状态");
    },
    async enroll(current, label) {
      if (current) await call("register", label, "--json");
      else await call("add", label);
    },
    launch,
  };
}

// 防止重复触发账号操作，保护读列表、切换和复核这一整段操作。
export async function exclusive<T>(support: string, task: () => Promise<T>) {
  await mkdir(support, { recursive: true });
  const lock = join(support, "account-operation.lock");
  try {
    await run("/usr/bin/shlock", ["-p", String(process.pid), "-f", lock]);
  } catch {
    throw new Notice("另一个账号操作尚未结束，请稍后再试");
  }
  try {
    return await task();
  } finally {
    await unlink(lock).catch(() => {});
  }
}

// OpenCodex 面板的配额视图与原生登录列表独立。重置卡命令只传查询参数。
export function quotaClient(preferred?: string) {
  return {
    list: (refresh: boolean): Promise<unknown> =>
      command(preferred, ["list", "openai", "--quota", ...(refresh ? ["--refresh"] : []), "--json"]),
    cards: (slot: string): Promise<unknown> => {
      if (!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,128}$/.test(slot) || slot === "main")
        throw new Notice("额度账号标识无效");
      return command(preferred, ["reset-credits", slot === "__main__" ? "main" : slot, "--json"]);
    },
  };
}
