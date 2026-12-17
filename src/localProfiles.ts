import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, mkdtemp, rename, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import { IsolatedRequest, localReading, requestCodex } from "./codexClient";
import { Host, Notice, validateSnapshot } from "./operations";

type Entry = { id: string; label: string; backup?: string };
type Storage = {
  getItem(key: string): Promise<string | undefined>;
  setItem(key: string, value: string): Promise<void>;
};
export const profilesKey = "local-profiles-v1";
const invalid = () => new Notice("请先在 Codex 桌面端使用 ChatGPT 登录，需使用默认的文件凭证存储");

// 仅提取身份和展示字段，不把凭证、原始邮箱或工作区 ID 交给渲染层。
export function identity(raw: string) {
  try {
    const data = JSON.parse(raw);
    const tokens = data.tokens;
    if (
      (data.auth_mode && data.auth_mode !== "chatgpt") ||
      data.OPENAI_API_KEY ||
      ![tokens.id_token, tokens.access_token, tokens.refresh_token].every(
        (v) => typeof v === "string" && v.trim(),
      )
    )
      throw invalid();
    const claims = JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString("utf8"));
    const auth = claims["https://api.openai.com/auth"];
    const user = auth?.chatgpt_user_id || claims.sub;
    const accountId = tokens.account_id ?? auth?.chatgpt_account_id;
    if (
      typeof user !== "string" ||
      !user ||
      typeof accountId !== "string" ||
      !accountId.trim() ||
      (auth?.chatgpt_account_id && auth.chatgpt_account_id !== accountId)
    )
      throw invalid();
    const id =
      "local-" +
      createHash("sha256")
        .update(JSON.stringify([user, accountId]))
        .digest("hex");
    return {
      id,
      accountId,
      email: claims.email,
      plan: auth?.chatgpt_plan_type,
    };
  } catch {
    throw invalid();
  }
}

async function readLogin(dir: string) {
  const file = await open(
    join(dir, "auth.json"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => {
    throw invalid();
  });
  try {
    const info = await file.stat();
    if (!info.isFile() || info.uid !== process.getuid?.() || info.nlink !== 1 || info.size > 512_000)
      throw invalid();
    const raw = await file.readFile("utf8");
    return { raw, ...identity(raw) };
  } finally {
    await file.close();
  }
}

type Options = Pick<Host, "processes" | "guard" | "launch"> & {
  dir: string;
  storage: Storage;
  login(dir: string, signal?: AbortSignal): Promise<void>;
  commit(task: () => Promise<void>): Promise<void>;
};
export function localProfiles(options: Options) {
  const { dir, storage, guard, processes, launch } = options;
  async function entries(): Promise<Entry[]> {
    const value = await storage.getItem(profilesKey);
    if (value === undefined) return [];
    const records = JSON.parse(value);
    if (!Array.isArray(records) || records.some((r) => !/^local-[0-9a-f]{64}$/.test(r?.id)))
      throw new Notice("本地账号记录异常，已停止");
    return records;
  }
  async function save(records: Entry[]) {
    const encoded = JSON.stringify(records);
    await storage.setItem(profilesKey, encoded);
    if ((await storage.getItem(profilesKey)) !== encoded) throw new Notice("Raycast 未能保存账号，已停止");
  }
  async function list() {
    const records = await entries();
    if (!records.length) return { activeProfileId: null, profiles: [] };
    const { id } = await readLogin(dir);
    if (!records.some((r) => r.id === id))
      throw new Notice("当前登录已在插件外更换，请先在桌面端登录已登记账号");
    return validateSnapshot({
      activeProfileId: id,
      profiles: records.map((r) => ({
        id: r.id,
        label: r.label,
        state: r.id === id ? "active" : "inactive",
      })),
    });
  }
  async function enroll(first: boolean, label: string, signal?: AbortSignal) {
    const records = await entries();
    const current = await readLogin(dir);
    if (first !== (records.length === 0) || (!first && !records.some((r) => r.id === current.id)))
      throw new Notice("当前登录有变，请刷新");
    const checkCanceled = () => {
      if (signal?.aborted) throw new Notice("已取消登录，可以重试");
    };
    // 浏览器授权可持续几分钟。仅在写入时上锁，并拒绝覆盖等待期间发生的变更。
    const commit = (entry: Entry) =>
      options.commit(async () => {
        await guard();
        const latest = await entries();
        if (JSON.stringify(latest) !== JSON.stringify(records) || (await readLogin(dir)).id !== current.id)
          throw new Notice("登录或账号列表已变化，请刷新后重试");
        checkCanceled();
        await save([...latest, entry]);
      });
    checkCanceled();
    if (first) return commit({ id: current.id, label });
    const stage = await mkdtemp(join(dir, ".raycast-login-"));
    try {
      await options.login(stage, signal);
      checkCanceled();
      const next = await readLogin(stage);
      if (records.some((r) => r.id === next.id)) throw new Notice("账号已登记，请在浏览器中选择另一个账号");
      await commit({ id: next.id, label, backup: next.raw });
    } finally {
      await rm(stage, { recursive: true, force: true, maxRetries: 4 });
    }
  }
  async function switchTo(target: string, expected?: string | null) {
    const records = await entries();
    const current = await readLogin(dir);
    const old = records.find((r) => r.id === current.id);
    const next = records.find((r) => r.id === target);
    if (!old || old.id !== expected || old === next || !next?.backup || identity(next.backup).id !== target)
      throw new Notice("登录身份已变化或缺少备用登录，未切换");
    // 先写回可能已轮换的凭证。中途退出时，由实际 auth.json 确定活动账号。
    old.backup = current.raw;
    await save(records);
    const tmp = join(dir, ".raycast-switch-" + randomUUID());
    const file = await open(tmp, "wx", 0o600);
    try {
      try {
        await file.writeFile(next.backup);
        await file.sync();
      } finally {
        await file.close();
      }
      await guard();
      if ((await processes()).length || (await readLogin(dir)).raw !== current.raw)
        throw new Notice("检测到 Codex 进程或登录变化，未切换");
      await rename(tmp, join(dir, "auth.json"));
    } finally {
      await unlink(tmp).catch(() => {});
    }
    delete next.backup;
    await save(records).catch(() => {}); // 已提交切换，下一次切走仍以实际文件覆盖备份。
  }
  return {
    guard,
    processes,
    launch,
    list,
    enroll,
    switchTo,
    async readUsage(binary: string, target: string, active: string, signal: AbortSignal) {
      const current = await readLogin(dir);
      if (current.id !== active) throw new Notice("当前账号已变化，请刷新");
      if (target === active) {
        const result = await requestCodex(binary, dir, {
          kind: "usage",
          signal,
        });
        return localReading(result, current);
      }
      return isolated(binary, target, { kind: "usage", signal });
    },
    isolated,
  };

  // 新功能一律使用临时会话，包括当前账号。只在用户查看或任务到期时取出凭证。
  async function isolated(
    binary: string,
    target: string,
    request: IsolatedRequest | { kind: "usage"; signal: AbortSignal },
  ) {
    const record = (await entries()).find((entry) => entry.id === target);
    if (!record) throw new Notice("账号已移除");
    const current = await readLogin(dir);
    const raw = target === current.id ? current.raw : record.backup;
    const owner = raw && identity(raw);
    if (!raw || !owner || owner.id !== target) throw new Notice("缺少匹配的备用登录，请检查账号");
    const stage = await mkdtemp(join(dir, ".raycast-usage-"));
    try {
      const result = await requestCodex(binary, stage, {
        ...request,
        session: {
          accessToken: JSON.parse(raw).tokens.access_token,
          chatgptAccountId: owner.accountId,
          chatgptPlanType: owner.plan,
        },
      });
      return request.kind === "usage" ? localReading(result, owner) : result;
    } finally {
      await rm(stage, { recursive: true, force: true, maxRetries: 4 });
    }
  }
}

export async function ensureLocalDirectory(dir: string) {
  const info = await lstat(dir).catch(() => undefined);
  if (!info?.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o022) throw invalid();
}
