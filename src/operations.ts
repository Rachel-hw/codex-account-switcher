// OpenCodex Native Profiles v1 的存储上限。
export const MAX_PROFILES = 32;
export class Notice extends Error {}
export function message(error: unknown): string {
  return error instanceof Notice ? error.message : "操作未完成，请在 Manage Codex Accounts 检查状态";
}
export type Profile = { id: string; label: string; state: "active" | "inactive" };
export type Snapshot = { activeProfileId: string | null; profiles: Profile[] };
export type Host = {
  processes(): Promise<string[]>;
  guard(): Promise<void>;
  list(): Promise<Snapshot>;
  switchTo(id: string, expected?: string | null): Promise<void>;
  enroll(current: boolean, label: string): Promise<void>;
  launch(): Promise<void>;
};

export function validateList(data: unknown, expected: string): Snapshot {
  const value = data as Snapshot & { effectiveCodexHome: string };
  if (value?.effectiveCodexHome !== expected)
    throw new Notice("OpenCodex 使用的目录与 ~/.codex 不一致，已停止");
  return validateSnapshot(value);
}

export function validateSnapshot(value: Snapshot): Snapshot {
  const profiles = value.profiles;
  if (
    !Array.isArray(profiles) ||
    profiles.some(
      (p) =>
        !p ||
        typeof p.id !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(p.id) ||
        typeof p.label !== "string" ||
        !p.label.trim() ||
        !["active", "inactive"].includes(p.state),
    ) ||
    new Set(profiles.map((p) => p.id)).size !== profiles.length
  )
    throw new Notice("账号列表格式异常，请检查 OpenCodex 版本");
  const active = profiles.filter((p) => p.state === "active");
  if (active.length !== (profiles.length ? 1 : 0) || (active[0]?.id ?? null) !== value.activeProfileId)
    throw new Notice("当前账号状态不明确，请先检查 OpenCodex");
  return { activeProfileId: value.activeProfileId, profiles };
}

async function ensureClosed(host: Host) {
  const apps = await host.processes();
  if (apps.length) throw new Notice("未切换，请先退出 " + apps.join("、") + " 再试");
}

export async function switchAccount(
  host: Host,
  target: string,
  expectedActive: string | null,
  onVerified?: (snapshot: Snapshot) => void,
): Promise<string> {
  // 优先提示用户退出应用，进程存在时不向 OpenCodex 发起任何命令。
  await ensureClosed(host);
  await host.guard();
  const { profiles, activeProfileId } = await host.list();
  if (activeProfileId !== expectedActive) throw new Notice("当前账号已变化，请刷新后重试");
  const next = profiles.find((p) => p.id === target);
  if (!next) throw new Notice("目标账号已变化，请刷新后重试");
  if (next.state === "active") throw new Notice("该账号已经在使用中");
  // --yes 是已退出的确认。列表查询期间用户可能重新启动客户端。
  await host.guard();
  await ensureClosed(host);
  await host.switchTo(next.id, activeProfileId);
  try {
    const after = await host.list();
    if (after.activeProfileId !== next.id) throw new Error();
    await host.guard();
    onVerified?.(after);
  } catch {
    // 切换可能已提交，不能用重试代替校验，否则会切回原账号。
    throw new Notice("已执行切换，但账号或路由复核未通过。请先检查状态，桌面端未启动");
  }
  try {
    await host.launch();
  } catch {
    return "已切换到 " + next.label + "，请手动打开 Codex 桌面端";
  }
  return "已切换到 " + next.label;
}

export function accountName(input: string, profiles: Profile[]) {
  const label = input.normalize("NFC").trim();
  if (!label || label.length > 64 || /^-|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(label))
    throw new Notice("请输入 1 到 64 个可见字符，不能以 - 开头");
  if (
    profiles.some((p) =>
      [p.label, p.id].some((v) => v.normalize("NFC").toLowerCase() === label.toLowerCase()),
    )
  )
    throw new Notice("账号名称已被使用，请换一个名称");
  return label;
}
export function sameProfiles(a: Snapshot, b: Snapshot) {
  return (
    a.activeProfileId === b.activeProfileId &&
    a.profiles.length === b.profiles.length &&
    a.profiles.every((p) =>
      b.profiles.some((q) => p.id === q.id && p.label === q.label && p.state === q.state),
    )
  );
}

export async function setup(host: Host, expected: Snapshot, input: string) {
  await host.guard();
  const before = await host.list();
  if (!sameProfiles(before, expected)) throw new Notice("账号列表已变化，请刷新后重试");
  const label = accountName(input, before.profiles);
  const count = before.profiles.length;
  if (count >= MAX_PROFILES) throw new Notice("已达到账号上限");
  await host.enroll(count === 0, label);
  const after = await host.list();
  if (
    after.profiles.length !== count + 1 ||
    !after.profiles.some((p) => p.label === label && p.state === (count ? "inactive" : "active")) ||
    (count > 0 && after.activeProfileId !== before.activeProfileId)
  )
    throw new Notice("请在账号列表确认登记结果");
  return after;
}
