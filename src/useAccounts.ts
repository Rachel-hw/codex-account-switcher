import { Cache, environment, LocalStorage, open, showHUD, showToast, Toast } from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import { codex, desktop, guard, launch, processes, signedBinary, exclusive } from "./mac";
import { message, Notice, sameProfiles, setup, Snapshot, switchAccount } from "./operations";
import { dashboard, Dashboard, History, Reading } from "./quota";

import { previewStore, reusable } from "./preview";
import { localProfiles, ensureLocalDirectory, profilesKey } from "./localProfiles";
import { requestCodex } from "./codexClient";

const accountCache = new Cache({ namespace: "account-list" });
const preview = previewStore(accountCache);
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
  const host = localProfiles({
    dir: codex,
    storage: LocalStorage,
    launch,
    processes,
    async guard() {
      await guard();
      await desktop();
      await ensureLocalDirectory(codex);
    },
    commit: (task) => exclusive(environment.supportPath, task),
    async login(dir, signal) {
      await requestCodex(await signedBinary(), dir, {
        kind: "login",
        open,
        signal,
      });
    },
  });
  const usage = useRef<{ cancel: AbortController; done: Promise<void> } | undefined>(undefined);
  async function stopUsage() {
    const current = usage.current;
    current?.cancel.abort();
    await current?.done.catch(() => {});
  }
  async function loadUsage(state: Snapshot, saved: History, force: boolean, stale: () => boolean) {
    const active = state.activeProfileId;
    const live: Record<string, Reading> = Object.create(null);
    const queue: string[] = [];
    for (const { id } of state.profiles) {
      const cached = id === active ? preview.recent(state) : saved[id]?.data;
      if (!force && cached && reusable(cached)) live[id] = cached;
      else queue.push(id);
    }
    setBoard(dashboard(state, live, saved));
    if (!active || !queue.length) return;
    const cancel = new AbortController();
    const done = (async () => {
      const binary = await signedBinary();
      if (stale()) return;
      await host.guard();
      let changed = false;
      async function worker() {
        while (!stale() && !cancel.signal.aborted) {
          const id = queue.shift();
          if (!id) return;
          try {
            const reading = await host.readUsage(binary, id, active!, cancel.signal);
            if (stale()) return;
            if (!sameProfiles(state, await host.list())) throw new Notice("账号已变化，请按 ⌘R 刷新");
            if (stale()) return;
            live[id] = reading;
            changed = true;
            setBoard(dashboard(state, live, saved));
            if (id === active) preview.rememberPanel(state, reading);
          } catch (e) {
            if (!stale())
              setIssues((old) => ({
                ...old,
                [id]: e instanceof Notice ? message(e) : "额度暂不可用，可按 ⌘R 重试",
              }));
          }
        }
      }
      // 限制并发进程数量。各账号独立更新，失败时保留该账号的快照。
      await Promise.all(Array.from({ length: Math.min(2, queue.length) }, worker));
      if (changed && !stale()) {
        await save(dashboard(state, live, saved).history).catch(() => {
          if (!stale()) setWarning("本地快照保存失败");
        });
      }
    })();
    usage.current = { cancel, done };
    try {
      await done;
    } finally {
      if (usage.current?.done === done) usage.current = undefined;
    }
  }
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>(preview.accounts);
  const [checking, setChecking] = useState(true);
  const [board, setBoard] = useState<Dashboard>();
  const [apps, setApps] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Record<string, string>>({});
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
    setIssues({});
    try {
      await stopUsage();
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
      if (!state.profiles.length && Object.keys(saved).length) {
        await LocalStorage.removeItem(cacheKey).catch(() => {});
        if (stale()) return;
      }
      try {
        await loadUsage(state, saved, force, stale);
      } catch (e) {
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
    // 旧缓存可能含有已不再管理的账号名称和面板快照。
    try {
      accountCache.remove("accounts-v1");
      accountCache.remove("recent-panel-v1");
    } catch {
      // 清理失败不影响新列表，预览只读取新版键。
    }
    void refresh();
    return () => {
      generation.current++;
      void stopUsage();
    };
  }, []);

  async function select(id: string) {
    if (busy || !snapshot || checking) return;
    setBusy(true);
    generation.current++;
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: "正在检查切换条件",
    });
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
  async function enroll(label: string, signal?: AbortSignal) {
    if (!snapshot || checking) throw new Notice("请先刷新账号列表");
    generation.current++;
    setBusy(true);
    try {
      await stopUsage();
      const after = await setup(host, snapshot, label, signal);
      preview.remember(after);
    } finally {
      setBusy(false);
      void refresh();
    }
  }
  async function clearLocal() {
    if (busy || checking) return;
    generation.current++;
    setBusy(true);
    try {
      await stopUsage();
      await exclusive(environment.supportPath, async () => {
        await LocalStorage.removeItem(profilesKey);
        await LocalStorage.removeItem(cacheKey);
        const empty = { activeProfileId: null, profiles: [] };
        preview.remember(empty);
        preview.rememberPanel(empty);
      });
      await showToast({
        style: Toast.Style.Success,
        title: "已清除账号登记，桌面端登录保持不变",
      });
    } catch {
      await showToast({
        style: Toast.Style.Failure,
        title: "清除未完成，请检查本机记录",
      });
    } finally {
      setBusy(false);
      void refresh();
    }
  }
  return {
    snapshot,
    board,
    apps,
    error,
    warning,
    issues,
    busy,
    loading,
    checking,
    refresh,
    select,
    enroll,
    clearLocal,
  };
}
