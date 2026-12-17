import { environment, LocalStorage, open } from "@raycast/api";
import { codex, desktop, guard, launch, processes, signedBinary, exclusive } from "./mac";
import { localProfiles, ensureLocalDirectory } from "./localProfiles";
import { requestCodex } from "./codexClient";
export const host = localProfiles({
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
