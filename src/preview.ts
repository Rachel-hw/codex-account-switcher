import { sameProfiles, Snapshot, validateSnapshot } from "./operations";
import type { PanelRow } from "./quota";

type Storage = {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
};
const accountsKey = "accounts-v1";
const panelKey = "recent-panel-v1";
const minute = 60_000;

// 只缓存渲染所需的列表字段，不保存 ocx 返回的其他身份信息。
function minimal(snapshot: Snapshot): Snapshot {
  return {
    activeProfileId: snapshot.activeProfileId,
    profiles: snapshot.profiles.map(({ id, label, state }) => ({ id, label, state })),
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
    recent(snapshot: Snapshot, now = Date.now()): PanelRow[] | undefined {
      try {
        const saved = JSON.parse(storage.get(panelKey) ?? "null");
        if (!saved || !sameProfiles(snapshot, saved.snapshot)) return;
        const rows: PanelRow[] = saved.rows;
        if (!rows.some((r) => r.slot === "__main__")) return;
        for (const { data } of rows) {
          const age = now - data.readAt;
          if (!Number.isFinite(age) || age < 0 || age >= minute || data.warning) return;
          if ([data.week, data.short, data.month].some((w) => w.reset !== undefined && w.reset <= now))
            return;
          if (data.cards?.expires.some((t) => t <= now)) return;
        }
        return rows;
      } catch {
        return;
      }
    },
    rememberPanel(snapshot: Snapshot, rows: PanelRow[]) {
      try {
        storage.set(panelKey, JSON.stringify({ snapshot: minimal(snapshot), rows }));
      } catch {
        /* 下次打开时重新查询。 */
      }
    },
  };
}
