import { Notice, sameProfiles, Snapshot } from "./operations";
import { panelRows, PanelRow, readTickets } from "./quota";

type Source = {
  list(force: boolean): Promise<unknown>;
  cards(slot: string): Promise<unknown>;
};

// 首轮额度和卡券分别发布。主账号槽位会随登录变化，所以每次发布前都要复核。
export async function refreshPanel(
  state: Snapshot,
  client: Source,
  verify: () => Promise<Snapshot>,
  force: boolean,
  stale: () => boolean,
  publish: (rows: PanelRow[]) => void,
) {
  const rows = panelRows(await client.list(force).catch(() => null));
  if (stale()) return;
  // 卡券网络请求与第一个身份检查并发，隔离正在展示的数据，避免未复核的结果提前出现。
  const withCards = rows.map((row) => ({ ...row, data: { ...row.data } }));
  let stopped = false;
  const tickets = readTickets(withCards, client.cards, () => stopped || stale());
  try {
    const current = await verify();
    if (stale()) return;
    if (!sameProfiles(state, current)) throw new Notice("账号已变化，请按 ⌘R 刷新");
    publish(rows);
    await tickets;
    if (stale()) return;
    const after = await verify();
    if (stale()) return;
    if (!sameProfiles(state, after)) throw new Notice("账号已变化，请按 ⌘R 刷新");
    return withCards;
  } finally {
    stopped = true;
  }
}
