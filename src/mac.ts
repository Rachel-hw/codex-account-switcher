import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { access, mkdir, readFile, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "smol-toml";
import { Notice } from "./operations";

const run = promisify(execFile);
const home = homedir();
export const codex = join(home, ".codex");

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

export function checkCodexConfig(codexConfig: string) {
  const config = parse(codexConfig);
  const profiles = config.profiles as Record<string, Record<string, unknown>> | undefined;
  const profile = typeof config.profile === "string" ? profiles?.[config.profile] : undefined;
  for (const layer of [config, profile]) {
    if (layer?.cli_auth_credentials_store !== undefined && layer.cli_auth_credentials_store !== "file")
      throw new Notice("账号切换仅支持 file 凭证存储");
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
export async function guard() {
  try {
    if (
      process.env.OPENAI_BASE_URL ||
      process.env.CHATGPT_BASE_URL ||
      (process.env.CODEX_HOME && process.env.CODEX_HOME !== codex)
    )
      throw new Notice("检测到非默认的 Codex 环境，请检查目录和路由");
    const config = await readFile(join(codex, "config.toml"), "utf8").catch((e) => {
      if (e.code === "ENOENT") return "";
      throw e;
    });
    checkCodexConfig(config);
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
  const { bundle } = await desktop();
  await run("/usr/bin/open", [bundle], { timeout: 8000 });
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
