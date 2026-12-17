import { sameProfiles, Snapshot, validateSnapshot } from "./operations";
import type { Reading } from "./quota";

type Storage = {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
};
const accountsKey = "local-accounts-v2";
const panelKey = "local-reading-v2";
const minute = 60_000;

export function reusable(data?: Reading, now = Date.now()) {
  if (!data || !Number.isFinite(data.readAt)) return false;
  const age = now - data.readAt;
  if (age < 0 || age >= minute) return false;
  if ([data.week, data.short, data.month].some((w) => !w || (w.reset !== undefined && w.reset <= now)))
    return false;
  return !data.cards?.expires?.some((t) => t <= now);
}

// 升级时不复用其他来源的账号列表。预览只包含渲染所需字段。
function minimal(snapshot: Snapshot): Snapshot {
  return {
    activeProfileId: snapshot.activeProfileId,
    profiles: snapshot.profiles.map(({ id, label, state }) => ({
      id,
      label,
      state,
    })),
  };
}

export function previewStore(storage: Storage) {
  return {
    accounts(): Snapshot | undefined {
      try {
        const value = JSON.parse(storage.get(accountsKey) ?? "null");
        if (!value || Date.now() - value.savedAt >= 24 * 60 * minute || !Number.isFinite(value.savedAt))
          return;
        return validateSnapshot(value.snapshot);
      } catch {
        return;
      }
    },
    remember(snapshot: Snapshot) {
      try {
        storage.set(accountsKey, JSON.stringify({ savedAt: Date.now(), snapshot: minimal(snapshot) }));
      } catch {
        /* 缓存被清理或空间不足不影响真实切换。 */
      }
    },
    recent(snapshot: Snapshot, now = Date.now()): Reading | undefined {
      try {
        const saved = JSON.parse(storage.get(panelKey) ?? "null");
        if (!saved || !sameProfiles(snapshot, saved.snapshot)) return;
        const data: Reading = saved.data;
        return reusable(data, now) ? data : undefined;
      } catch {
        return;
      }
    },
    rememberPanel(snapshot: Snapshot, data?: Reading) {
      try {
        storage.set(panelKey, JSON.stringify({ snapshot: minimal(snapshot), data }));
      } catch {
        /* 下次打开时重新查询。 */
      }
    },
  };
}
