import { Color, Icon, List } from "@raycast/api";
import { countdown, dateTime, Display, remaining, WindowUsage } from "./quota";
import type { Plan } from "./weekly";
export const status = {
  ready: "等待重置",
  sent: "已发送",
  used: "已有用量，跳过",
  unknown: "发送结果待确认，已暂停",
  paused: "查询失败，已暂停",
  retry: "未发送，稍后重试",
};
const Meta = List.Item.Detail.Metadata;
const tone = (value: number) => (value <= 10 ? Color.Red : value <= 25 ? Color.Orange : Color.Green);

export function weeklyTag(view?: Display) {
  if (!view) return;
  const value = remaining(view.data.week);
  const prefix = view.source === "cached" ? "快照 · " : "";
  if (value !== undefined)
    return {
      value: prefix + "周余 " + value + "%",
      color: view.source === "cached" ? Color.SecondaryText : tone(value),
    };
  if (view.data.week.reset && view.data.week.reset <= Date.now())
    return { value: "待刷新", color: Color.Orange };
}

function Window({ label, usage }: { label: string; usage: WindowUsage }) {
  const value = remaining(usage);
  const elapsed = usage.reset !== undefined && usage.reset <= Date.now();
  return (
    <>
      <Meta.Label
        title={label + "剩余"}
        text={
          value === undefined
            ? elapsed
              ? "已到重置时间，待刷新"
              : "未提供"
            : { value: value + "%", color: tone(value) }
        }
      />
      {usage.reset && !elapsed ? (
        <Meta.Label
          title="重置时间"
          icon={Icon.Clock}
          text={dateTime(usage.reset) + " · " + countdown(usage.reset) + "后"}
        />
      ) : null}
    </>
  );
}

export function QuotaDetail({
  plan,
  enabled,
  view,
  loading,
  checking,
  apps,
  warning,
}: {
  plan?: Plan;
  enabled: boolean;
  view?: Display;
  loading: boolean;
  checking?: boolean;
  apps: string[];
  warning: string;
}) {
  const d = view?.data;
  const cards = d?.cards;
  const expired = cards?.expires.some((t) => t <= Date.now());
  const tickets = cards ? (expired ? "已到期，待刷新" : cards.count + " 张") : loading ? "查询中…" : "未取得";
  const duration = d?.short.duration;
  return (
    <List.Item.Detail
      metadata={
        <Meta>
          {d && view ? (
            <>
              <Meta.Label title="账号" text={d.email ?? "未提供邮箱"} />
              <Meta.Label title="套餐" text={d.plan?.toUpperCase() ?? "未提供"} />
              <Meta.Separator />
              <Window label="每周额度" usage={d.week} />
              {d.short.used !== undefined || d.short.reset ? (
                <Window label={duration ? duration / 3600 + " 小时额度" : "短期额度"} usage={d.short} />
              ) : null}
              {d.month.used !== undefined || d.month.reset ? (
                <Window label="每月额度" usage={d.month} />
              ) : null}
              <Meta.Separator />
              <Meta.Label title="可用重置卡" text={tickets} />
              {cards?.expires
                .filter((ms) => ms > Date.now())
                .map((ms, i) => (
                  <Meta.Label key={i} title={i === 0 ? "最近到期" : "到期时间"} text={dateTime(ms)} />
                ))}
              <Meta.Separator />
              <Meta.Label title="数据来源" text={view.source === "cached" ? "本地快照" : "Codex 账号额度"} />
              <Meta.Label title="读取时间" text={dateTime(d.readAt)} />
            </>
          ) : (
            <>
              <Meta.Label title="额度" text={loading ? "查询中…" : "尚无记录"} />
              {!loading && !warning ? <Meta.Label title="获取方式" text="按 ⌘R 刷新" /> : null}
            </>
          )}
          {warning ? <Meta.Label title="提示" text={warning} /> : null}
          <Meta.Separator />
          <Meta.Label
            title="每周自动激活"
            text={!enabled ? "关闭" : plan ? status[plan.status] : "等待首次检查"}
          />
          {plan?.checked ? <Meta.Label title="上次检查" text={dateTime(plan.checked)} /> : null}
          {plan?.next && plan.status !== "paused" ? (
            <Meta.Label title="本账号重置时间" text={dateTime(plan.next)} />
          ) : null}
          {plan && ["unknown", "paused"].includes(plan.status) ? (
            <Meta.Label title="恢复" text="核对后重新开启总开关" />
          ) : null}
          <Meta.Label title="登录管理" text={checking ? "核对中…" : "Codex 桌面端"} />
          {apps.map((app) => (
            <Meta.Label key={app} title="切换前请退出" text={{ value: app, color: Color.Orange }} />
          ))}
        </Meta>
      }
    />
  );
}
