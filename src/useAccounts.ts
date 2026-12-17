import {
  Cache,
  environment,
  getPreferenceValues,
  LocalStorage,
  open,
  showHUD,
  showToast,
  Toast,
} from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import {
  codex,
  desktop,
  guard,
  launch,
  mode,
  processes,
  signedBinary,
  createHost,
  exclusive,
  quotaClient,
} from "./mac";
import { message, Notice, sameProfiles, setup, Snapshot, switchAccount } from "./operations";
import { dashboard, Dashboard, History, PanelRow } from "./quota";

import { previewStore } from "./preview";
import { localProfiles, ensureLocalDirectory, profilesKey } from "./localProfiles";
import { requestCodex, localReading } from "./codexClient";
import { refreshPanel } from "./refreshPanel";

const preview = previewStore(new Cache({ namespace: "account-list" }));
const cacheKey = "quota-history-v1";
async function history(): Promise<History> {
  try {
    return JSON.parse((await LocalStorage.getItem<string>(cacheKey)) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
const save = (data: History) => LocalStorage.setItem(cacheKey, JSON.stringify(data));

export function useAccounts() {
  const preferred = getPreferenceValues<{ ocxPath?: string }>().ocxPath;
  const [local, setLocal] = useState<boolean>();
  const ocx = createHost(preferred);
  const native = localProfiles({
    dir: codex,
    storage: LocalStorage,
    launch,
    processes,
    async guard() {
      await guard(true);
      await desktop();
      await ensureLocalDirectory(codex);
    },
    async login(dir) {
      await requestCodex(await signedBinary(), dir, { kind: "login", open });
    },
  });
  const host = local ? native : ocx;
  const usage = useRef<{ cancel: AbortController; done: Promise<PanelRow[]> } | undefined>(undefined);
  async function stopUsage() {
    const current = usage.current;
    current?.cancel.abort();
    await current?.done.catch(() => {});
  }
  async function loadUsage(state: Snapshot) {
    const cancel = new AbortController();
    const done = (async () => {
      const binary = await signedBinary();
      if (cancel.signal.aborted) throw Error();
      await native.guard();
      const owner = await native.readIdentity();
      if (owner.id !== state.activeProfileId) throw Error();
      const result = await requestCodex(binary, codex, { kind: "usage", signal: cancel.signal });
      if (!sameProfiles(state, await native.list())) throw Error();
      return localReading(result, owner);
    })();
    usage.current = { cancel, done };
    try {
      return await done;
    } finally {
      if (usage.current?.done === done) usage.current = undefined;
    }
  }
  const client = quotaClient(preferred);
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>(preview.accounts);
  const [checking, setChecking] = useState(true);
  const [board, setBoard] = useState<Dashboard>();
  const [apps, setApps] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);

  async function refresh(force = false) {
    const seq = ++generation.current;
    const stale = () => seq !== generation.current;
    setLoading(true);
    setChecking(true);
    setError("");
    setWarning("");
    try {
      await stopUsage();
      const isLocal = (await mode(preferred)) === "local";
      if (stale()) return;
      setLocal(isLocal);
      const host = isLocal ? native : ocx;
      await host.guard();
      if (stale()) return;
      const savedPromise = history();
      // 进程信息只供展示。执行切换时仍会独立检查两次，不让 ps 阻塞账号列表。
      void host.processes().then(
        (names) => {
          if (!stale()) setApps(names);
        },
        () => {
          if (!stale()) setWarning("暂时无法读取进程状态");
        },
      );
      const state = await host.list();
      if (stale()) return;
      preview.remember(state);
      setSnapshot(state);
      setChecking(false);
      setBoard((old) => (snapshot && sameProfiles(snapshot, state) ? old : undefined));
      const saved = await savedPromise;
      if (stale()) return;
      const recent = force ? undefined : preview.recent(state);
      setBoard(dashboard(state, recent ?? [], saved));
      if (recent || !state.profiles.length) return;
      try {
        const rows = isLocal
          ? await loadUsage(state)
          : await refreshPanel(state, client, host.list, force, stale, (partial) => {
              if (!partial.some((r) => r.slot === "__main__")) setWarning("未取得当前登录的额度");
              setBoard(dashboard(state, partial, saved));
            });
        if (!rows || stale()) return;
        const full = dashboard(state, rows, saved);
        setBoard(full);
        preview.rememberPanel(state, rows);
        await save(full.history).catch(() => {
          if (!stale()) setWarning("本地快照保存失败");
        });
      } catch (e) {
        if (!isLocal && e instanceof Notice) throw e;
        if (!stale()) setWarning(e instanceof Notice ? message(e) : "额度暂不可用，可按 ⌘R 重试");
      }
    } catch (e) {
      if (!stale()) {
        setError(message(e));
        setSnapshot(undefined);
        setBoard(undefined);
      }
    } finally {
      if (!stale()) {
        setLoading(false);
        setChecking(false);
      }
    }
  }
  useEffect(() => {
    void refresh();
    return () => {
      generation.current++;
      void stopUsage();
    };
  }, []);

  async function select(id: string) {
    if (busy || !snapshot || local === undefined) return;
    setBusy(true);
    generation.current++;
    const toast = await showToast({ style: Toast.Style.Animated, title: "正在检查切换条件" });
    try {
      await stopUsage();
      const result = await exclusive(environment.supportPath, () =>
        switchAccount(host, id, snapshot.activeProfileId, preview.remember),
      );
      await toast.hide();
      await showHUD(result);
    } catch (e) {
      toast.style = Toast.Style.Failure;
      toast.title = message(e);
      void refresh();
    } finally {
      setBusy(false);
    }
  }
  async function enroll(label: string) {
    if (!snapshot || local === undefined) throw new Notice("请先刷新账号列表");
    generation.current++;
    setBusy(true);
    try {
      await stopUsage();
      const after = await exclusive(environment.supportPath, () => setup(host, snapshot, label));
      preview.remember(after);
    } finally {
      setBusy(false);
      void refresh();
    }
  }
  async function clearLocal() {
    if (!local || busy) return;
    generation.current++;
    setBusy(true);
    try {
      await stopUsage();
      await exclusive(environment.supportPath, async () => {
        await LocalStorage.removeItem(profilesKey);
        const saved = await history();
        for (const key of Object.keys(saved)) if (key.startsWith("local-")) delete saved[key];
        await save(saved);
        const empty = { activeProfileId: null, profiles: [] };
        preview.remember(empty);
        preview.rememberPanel(empty, []);
      });
      await showToast({ style: Toast.Style.Success, title: "已清除独立模式登记，桌面端登录保持不变" });
    } catch {
      await showToast({ style: Toast.Style.Failure, title: "清除未完成，请检查本机记录" });
    } finally {
      setBusy(false);
      void refresh();
    }
  }
  async function link(id: string, row?: PanelRow) {
    if (!snapshot || !board || busy) return;
    generation.current++;
    setBusy(true);
    try {
      await exclusive(environment.supportPath, async () => {
        if (!sameProfiles(snapshot, await host.list())) throw new Notice("账号已变化，请重新选择");
        const next = { ...board.history };
        if (row) {
          if (!row.data.key || snapshot.activeProfileId === id || next[id])
            throw new Notice("请检查待关联的账号");
          next[id] = { manual: true, data: row.data };
        } else if (next[id]?.manual) delete next[id];
        await save(next);
      });
      await showToast({
        style: Toast.Style.Success,
        title: row ? "额度已关联，仅影响本地展示" : "已解除关联",
      });
    } catch (e) {
      await showToast({ style: Toast.Style.Failure, title: message(e) });
    } finally {
      setBusy(false);
      void refresh();
    }
  }
  return {
    local,
    snapshot,
    board,
    apps,
    error,
    warning,
    busy,
    loading,
    checking,
    refresh,
    select,
    enroll,
    clearLocal,
    link,
  };
}
