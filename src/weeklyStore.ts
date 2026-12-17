import { LocalStorage, environment } from "@raycast/api";
import { randomUUID } from "node:crypto";
import { exclusive, signedBinary } from "./mac";
import { host } from "./host";
import {
  activate,
  failed,
  legacyKey,
  observe,
  off,
  parseSchedule,
  queryBatch,
  Schedule,
  scheduleKey,
  tickKey,
} from "./weekly";
import { Notice, sameProfiles, Snapshot } from "./operations";
import type { Reading } from "./quota";

export const readSchedule = async () => parseSchedule(await LocalStorage.getItem<string>(scheduleKey));
const changed = () => new Notice("自动激活设置已变化，请刷新");
async function persist(state: Schedule) {
  const encoded = JSON.stringify(state);
  await LocalStorage.setItem(scheduleKey, encoded);
  if ((await LocalStorage.getItem(scheduleKey)) !== encoded) throw new Notice("自动激活设置保存失败");
}
export async function clearSchedule() {
  await LocalStorage.removeItem(scheduleKey);
  await LocalStorage.removeItem(legacyKey);
  await LocalStorage.removeItem(tickKey);
}
export async function toggleSchedule(previous: Schedule) {
  return exclusive(environment.supportPath, async () => {
    if ((await readSchedule()).version !== previous.version) throw changed();
    await clearSchedule();
    if (previous.version) return off();
    const next = { version: randomUUID(), plans: {} };
    await persist(next);
    return next;
  });
}

type Panel = {
  snapshot: Snapshot;
  signal: AbortSignal;
  onReading: (id: string, reading: Reading) => void;
  onFailure: (id: string, e: unknown) => void;
};

// 前台与后台共用整批查询锁。账号写锁仅覆盖短暂的版本复核和持久化，可随时关闭总开关。
export async function sweep(expected: Schedule, panel?: Panel) {
  return exclusive(
    environment.supportPath,
    async () => {
      const state = await readSchedule();
      if (!state.version || state.version !== expected.version) throw changed();
      const signal = panel?.signal ?? new AbortController().signal;
      const assertRunning = () => {
        if (signal.aborted) throw changed();
      };
      await host.guard();
      const snapshot = await host.list();
      if (panel && !sameProfiles(panel.snapshot, snapshot)) throw new Notice("账号已变化，请刷新");
      const active = snapshot.activeProfileId;
      if (!active) return state;
      const ids = snapshot.profiles.map((p) => p.id);
      if (!ids.length) return state;
      const binary = await signedBinary();
      const rows = new Map<string, Reading>();
      await queryBatch(ids, async (id) => {
        if (signal.aborted) return;
        try {
          // 后台一律隔离。面板复用正常的额度查询，不为提前重置检测重复拉取。
          const row = panel
            ? await host.readUsage(binary, id, active, signal)
            : await host.isolated(binary, id, { kind: "usage", signal });
          if (signal.aborted) return;
          if (panel && !sameProfiles(snapshot, await host.list())) throw changed();
          rows.set(id, row);
          panel?.onReading(id, row);
        } catch (e) {
          if (!signal.aborted) panel?.onFailure(id, e);
        }
      });
      assertRunning();
      if (!sameProfiles(snapshot, await host.list())) throw changed();
      const save = () =>
        exclusive(environment.supportPath, async () => {
          if ((await readSchedule()).version !== state.version || !sameProfiles(snapshot, await host.list()))
            throw changed();
          assertRunning();
          await persist(state);
        });
      for (const id of Object.keys(state.plans)) if (!ids.includes(id)) delete state.plans[id];
      let complete = true;
      for (const id of ids) {
        assertRunning();
        const row = rows.get(id);
        const previous = state.plans[id];
        if (!row) {
          complete = false;
          state.plans[id] = failed(previous);
          continue;
        }
        const decision = observe(previous, row.week);
        if (!decision.activate) {
          state.plans[id] = decision.plan;
          if (!decision.plan.checked || decision.plan.status === "retry" || decision.plan.status === "paused")
            complete = false;
          continue;
        }
        // 仅复核各自到期或从有用量恢复满额的账号。复核期间若已有人使用则不再发送。
        const result = await activate(
          previous,
          async (marker) => {
            await host.guard();
            state.plans[id] = marker;
            await save();
          },
          (beforeSend) => host.isolated(binary, id, { kind: "activate", signal, beforeSend }),
        );
        state.plans[id] = result;
        if (result.status === "sent" || result.status === "used") {
          const updated = {
            ...row,
            week: { ...row.week, reset: result.next, used: result.used },
            readAt: Date.now(),
          };
          panel?.onReading(id, updated);
        }
      }
      if (complete) state.lastFull = Date.now();
      await save();
      return state;
    },
    "weekly-sweep.lock",
  );
}
