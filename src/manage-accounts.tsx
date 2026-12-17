import {
  Action,
  ActionPanel,
  Color,
  confirmAlert,
  Form,
  Icon,
  List,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import { accountName, message, Profile } from "./operations";
import { QuotaDetail, weeklyTag } from "./QuotaDetail";
import { WeeklyItem } from "./WeeklyItem";
import { ActivityDetail } from "./ActivityDetail";
import { useAccounts } from "./useAccounts";

function AddProfile({
  profiles,
  enroll,
}: {
  profiles: Profile[];
  enroll: (name: string, signal?: AbortSignal) => Promise<void>;
}) {
  const { pop } = useNavigation();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string>();
  const attempt = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      attempt.current?.abort();
    },
    [],
  );
  const first = profiles.length === 0;
  const title = first ? "登记当前账号" : "添加账号";
  async function submit({ label }: { label: string }) {
    if (attempt.current) return;
    let name: string;
    try {
      name = accountName(label, profiles);
    } catch (e) {
      setError(message(e));
      return;
    }
    const controller = new AbortController();
    attempt.current = controller;
    setRunning(true);
    setError(undefined);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: first ? "正在登记账号" : "请在浏览器中完成登录",
    });
    try {
      await enroll(name, controller.signal);
      toast.style = Toast.Style.Success;
      toast.title = "已添加 " + name;
      pop();
    } catch (e) {
      toast.style = Toast.Style.Failure;
      toast.title = message(e);
    } finally {
      attempt.current = undefined;
      setRunning(false);
    }
  }
  return (
    <Form
      navigationTitle={title}
      isLoading={running}
      actions={
        <ActionPanel>
          {running && !first ? (
            <Action title="取消登录" icon={Icon.XMarkCircle} onAction={() => attempt.current?.abort()} />
          ) : (
            <Action.SubmitForm title={first ? title : "打开浏览器登录"} onSubmit={submit} />
          )}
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
          first
            ? "登记当前桌面端的 ChatGPT 登录。切换时插件会读取和替换 ~/.codex/auth.json，备用登录保存在 Raycast 本地加密存储中。仅登记你自己的账号。"
            : "在浏览器中选择另一个账号，登录完成前保持面板打开。若浏览器登录失败，可在此取消登录并重试。备用登录保存在 Raycast 本地加密存储中。"
        }
      />
    </Form>
  );
}

export default function ManageAccounts() {
  const {
    snapshot,
    weekly,
    tick,
    schedule,
    board,
    apps,
    error,
    warning,
    issues,
    loading,
    checking,
    busy,
    refresh,
    select,
    enroll,
    clearLocal,
  } = useAccounts();
  const profiles = snapshot?.profiles ?? [];
  const current = profiles.find((p) => p.state === "active");
  const other = profiles.filter((p) => p.state === "inactive");
  const addTitle = profiles.length ? "添加账号" : "登记当前账号";
  function actions(p?: Profile, addFirst = false) {
    const add =
      snapshot && !busy && !checking ? (
        <Action.Push
          title={addTitle}
          icon={Icon.AddPerson}
          shortcut={{ modifiers: ["cmd"], key: "n" }}
          target={<AddProfile profiles={profiles} enroll={enroll} />}
        />
      ) : null;
    return (
      <ActionPanel>
        {addFirst ? add : null}
        {p?.state === "inactive" && !busy && !checking ? (
          <Action title={"切换到 " + p.label} icon={Icon.ArrowRight} onAction={() => select(p.id)} />
        ) : null}
        {!busy ? (
          <Action
            title="刷新账号和额度"
            icon={Icon.ArrowClockwise}
            onAction={() => refresh(true)}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
          />
        ) : null}
        {p && !busy && !checking ? (
          <Action.Push
            title="查看 Token 用量"
            icon={Icon.BarChart}
            shortcut={{ modifiers: ["cmd"], key: "u" }}
            target={<ActivityDetail profile={p} />}
          />
        ) : null}
        {!addFirst ? add : null}
        {error ? <Action.OpenInBrowser title="获取桌面端" url="https://chatgpt.com/codex" /> : null}
        {!busy && !checking && (profiles.length > 0 || error) ? (
          <Action
            title="清除全部账号登记"
            icon={Icon.Trash}
            style={Action.Style.Destructive}
            onAction={async () => {
              if (
                await confirmAlert({
                  title: "清除全部账号登记？",
                  message:
                    "这会移除本插件保存的所有备用登录、自动激活计划和本地统计记录。桌面端当前登录不变，其他账号需重新登录。",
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
    const view = board?.views[p.id];
    const tag = weeklyTag(view);
    const pending = loading && !issues[p.id] && view?.source !== "current";
    const active = p.state === "active";
    return (
      <List.Item
        key={p.id}
        id={p.id}
        title={p.label}
        subtitle={tag ? undefined : (view?.data.plan ?? (pending ? "查询中…" : "暂无额度"))}
        icon={{
          source: active ? Icon.CheckCircle : Icon.Person,
          tintColor: active ? Color.Green : Color.SecondaryText,
        }}
        keywords={[view?.data.email ?? "", view?.data.plan ?? ""]}
        accessories={tag ? [{ tag }] : []}
        detail={
          <QuotaDetail
            plan={weekly.plans[p.id]}
            enabled={!!weekly.version}
            view={view}
            checking={checking}
            loading={pending}
            apps={apps}
            warning={issues[p.id] || warning}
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
      searchBarPlaceholder="搜索账号、邮箱或套餐 · ⌘U 查看用量 · ⌘K 更多操作"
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
          <List.Section title="账号设置">
            <List.Item
              id="add"
              title={addTitle}
              icon={Icon.AddPerson}
              actions={actions(undefined, true)}
              detail={
                <List.Item.Detail
                  markdown={
                    profiles.length
                      ? "### 添加原生账号\n\n为新账号命名，在浏览器中完成登录。当前登录保持不变。"
                      : "### 首次设置\n\n1. 在 Codex 桌面端登录第一个 ChatGPT 账号。\n2. 按回车为当前账号命名。\n3. 按 ⌘N 在浏览器中添加其他账号。\n\n切换前请按 ⌘Q 退出桌面端。"
                  }
                />
              }
            />
            {profiles.length > 0 ? (
              <WeeklyItem
                profiles={profiles}
                schedule={weekly}
                tick={tick}
                toggle={schedule}
                disabled={busy || checking}
                refresh={() => refresh(true)}
              />
            ) : null}
          </List.Section>
        </>
      ) : null}
    </List>
  );
}
