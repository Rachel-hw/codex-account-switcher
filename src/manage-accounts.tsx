import {
  Action,
  ActionPanel,
  Color,
  confirmAlert,
  Form,
  Icon,
  List,
  openExtensionPreferences,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { useState } from "react";
import { accountName, message, Profile, MAX_PROFILES } from "./operations";
import { PanelRow } from "./quota";
import { QuotaDetail, weeklyTag } from "./QuotaDetail";
import { useAccounts } from "./useAccounts";

function AddProfile({
  local,
  profiles,
  enroll,
}: {
  local: boolean;
  profiles: Profile[];
  enroll: (name: string) => Promise<void>;
}) {
  const { pop } = useNavigation();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string>();
  const first = profiles.length === 0;
  const title = first ? "登记当前账号" : "添加账号";
  async function submit({ label }: { label: string }) {
    if (running) return;
    let name: string;
    try {
      name = accountName(label, profiles);
    } catch (e) {
      setError(message(e));
      return;
    }
    setRunning(true);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: first ? "正在登记账号" : "请在浏览器中完成登录",
    });
    try {
      await enroll(name);
      toast.style = Toast.Style.Success;
      toast.title = "已添加 " + name;
      pop();
    } catch (e) {
      toast.style = Toast.Style.Failure;
      toast.title = message(e);
      setRunning(false);
    }
  }
  return (
    <Form
      navigationTitle={title}
      isLoading={running}
      actions={
        <ActionPanel>
          <Action.SubmitForm title={first ? title : "打开浏览器登录"} onSubmit={submit} />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="label"
        title="账号名称"
        placeholder="例如 个人 Pro、工作账号"
        error={error}
        onChange={() => setError(undefined)}
        autoFocus
      />
      <Form.Description
        text={
          local
            ? first
              ? "登记当前桌面端的 ChatGPT 登录。切换时插件会读取和替换 ~/.codex/auth.json，备用登录保存在 Raycast 本地加密存储中。仅登记你自己的账号。"
              : "使用 Codex 桌面端自带的登录流程。请在浏览器中选择另一个账号，登录完成前保持面板打开。备用登录保存在 Raycast 本地加密存储中。"
            : first
              ? "登记当前 Codex 登录。OpenCodex 使用系统钥匙串保护密钥。"
              : "在浏览器中选择另一个 ChatGPT 账号。OpenCodex 会加密保存登录身份，当前账号保持不变。请保持此页面打开直到完成。"
        }
      />
    </Form>
  );
}

export default function ManageAccounts() {
  const {
    local,
    snapshot,
    board,
    apps,
    error,
    warning,
    loading,
    checking,
    busy,
    refresh,
    select,
    enroll,
    clearLocal,
    link,
  } = useAccounts();
  const profiles = snapshot?.profiles ?? [];
  const current = profiles.find((p) => p.state === "active");
  const other = profiles.filter((p) => p.state === "inactive");
  const addTitle = profiles.length ? "添加账号" : "登记当前账号";
  const available = board?.unlinked.filter((r) => r.data.key) ?? [];
  const unbound = other.filter((p) => !board?.history[p.id]);
  const rowName = (r: PanelRow) =>
    (r.data.email ?? "未提供邮箱") + " · " + (r.data.plan ?? "未知套餐") + " · " + r.slot.slice(-4);
  async function associate(p: Profile, r: PanelRow) {
    if (
      await confirmAlert({
        title: "关联到 " + p.label + "？",
        message:
          rowName(r) + "\n请确认两个身份属于同一账号。此操作只影响本机的额度展示，后续登录会重新核对。",
        primaryAction: { title: "关联额度" },
      })
    )
      await link(p.id, r);
  }
  function actions(p?: Profile, row?: PanelRow, addFirst = false) {
    const add =
      snapshot && !busy && !checking && profiles.length < MAX_PROFILES ? (
        <Action.Push
          title={addTitle}
          icon={Icon.AddPerson}
          shortcut={{ modifiers: ["cmd"], key: "n" }}
          target={<AddProfile local={!!local} profiles={profiles} enroll={enroll} />}
        />
      ) : null;
    return (
      <ActionPanel>
        {addFirst ? add : null}
        {p?.state === "inactive" && !busy && !checking ? (
          <Action title={"切换到 " + p.label} icon={Icon.ArrowRight} onAction={() => select(p.id)} />
        ) : null}
        {row?.data.key && unbound.length > 0 && !busy ? (
          <ActionPanel.Submenu title="关联到原生账号" icon={Icon.Link}>
            {unbound.map((candidate) => (
              <Action key={candidate.id} title={candidate.label} onAction={() => associate(candidate, row)} />
            ))}
          </ActionPanel.Submenu>
        ) : null}
        {!busy ? (
          <Action
            title="刷新账号和额度"
            icon={Icon.ArrowClockwise}
            onAction={() => refresh(true)}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
          />
        ) : null}
        {p && !busy && unbound.includes(p) && available.length > 0 ? (
          <ActionPanel.Submenu title="关联面板额度" icon={Icon.Link}>
            {available.map((r) => (
              <Action key={r.slot} title={rowName(r)} onAction={() => associate(p, r)} />
            ))}
          </ActionPanel.Submenu>
        ) : null}
        {p && !busy && board?.native[p.id]?.manual ? (
          <Action title="解除额度关联" icon={Icon.MinusCircle} onAction={() => link(p.id)} />
        ) : null}
        {!addFirst ? add : null}
        {local && error ? <Action.OpenInBrowser title="获取桌面端" url="https://chatgpt.com/codex" /> : null}
        <Action title="打开插件设置" icon={Icon.Gear} onAction={openExtensionPreferences} />
        {local && !busy && !checking && (profiles.length > 0 || error) ? (
          <Action
            title="清除独立模式的全部登记"
            icon={Icon.Trash}
            style={Action.Style.Destructive}
            onAction={async () => {
              if (
                await confirmAlert({
                  title: "清除独立模式的全部登记？",
                  message:
                    "这会移除本插件保存的所有备用登录和本地额度记录。桌面端当前登录不变，其他账号需重新登录。",
                  primaryAction: { title: "清除全部登记" },
                })
              )
                await clearLocal();
            }}
          />
        ) : null}
      </ActionPanel>
    );
  }
  function item(p: Profile) {
    const view = board?.native[p.id];
    const tag = weeklyTag(view);
    const active = p.state === "active";
    return (
      <List.Item
        key={p.id}
        id={p.id}
        title={p.label}
        subtitle={tag ? undefined : (view?.data.plan ?? (loading ? "" : "暂无额度"))}
        icon={{
          source: active ? Icon.CheckCircle : Icon.Person,
          tintColor: active ? Color.Green : Color.SecondaryText,
        }}
        keywords={[view?.data.email ?? "", view?.data.plan ?? ""]}
        accessories={tag ? [{ tag }] : []}
        detail={
          <QuotaDetail
            local={local}
            view={view}
            checking={checking}
            loading={loading}
            apps={apps}
            warning={warning}
          />
        }
        actions={actions(p)}
      />
    );
  }
  const activeSection = current ? (
    <List.Section title={checking ? "上次登录 · 核对中" : "当前账号"}>{item(current)}</List.Section>
  ) : null;
  return (
    <List
      isShowingDetail={!!snapshot}
      isLoading={busy || (!snapshot && loading)}
      searchBarPlaceholder="搜索账号、邮箱或套餐，选中其他账号后回车切换"
    >
      {error ? (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="无法读取账号"
          description={error}
          actions={actions()}
        />
      ) : null}
      {snapshot ? (
        <>
          {activeSection}
          {other.length ? (
            <List.Section title="其他账号" subtitle={String(other.length)}>
              {other.map(item)}
            </List.Section>
          ) : null}
          {!!board?.unlinked.length ? (
            <List.Section title="OpenCodex 面板 · 未关联">
              {board.unlinked.map((r) => {
                const view = { data: r.data, source: "pool" as const };
                const tag = weeklyTag(view);
                return (
                  <List.Item
                    key={r.slot}
                    id={"pool-" + r.slot}
                    title={r.data.email ?? "面板账号"}
                    subtitle={r.slot.slice(-4)}
                    icon={Icon.Link}
                    accessories={tag ? [{ tag }] : []}
                    detail={<QuotaDetail view={view} loading={loading} apps={[]} warning={warning} />}
                    actions={actions(undefined, r)}
                  />
                );
              })}
            </List.Section>
          ) : null}
          {profiles.length < MAX_PROFILES ? (
            <List.Section title={local ? "账号设置 · 独立模式" : "账号设置 · OpenCodex"}>
              <List.Item
                id="add"
                title={addTitle}
                icon={Icon.AddPerson}
                actions={actions(undefined, undefined, true)}
                detail={
                  <List.Item.Detail
                    markdown={
                      profiles.length
                        ? "### 添加原生账号\n\n为新账号命名，在浏览器中完成登录。当前登录保持不变。"
                        : local
                          ? "### 首次设置\n\n1. 在 Codex 桌面端登录第一个 ChatGPT 账号。\n2. 按回车为当前账号命名。\n3. 按 ⌘N 在浏览器中添加其他账号。\n\n无需安装 OpenCodex。切换前请按 ⌘Q 退出桌面端。"
                          : "### 首次设置\n\n先登记当前 Codex 账号，再添加其他账号。"
                    }
                  />
                }
              />
            </List.Section>
          ) : null}
        </>
      ) : null}
    </List>
  );
}
