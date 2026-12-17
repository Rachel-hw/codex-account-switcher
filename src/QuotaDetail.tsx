import { Color, Icon, List } from "@raycast/api";
import { countdown, dateTime, Display, remaining, WindowUsage } from "./quota";
const Meta = List.Item.Detail.Metadata;
const sources = {
  current: "当前登录",
  matched: "账号池匹配",
  manual: "手动关联",
  cached: "本地快照",
  pool: "账号池 · 未关联",
};
const tone = (value: number) => (value <= 10 ? Color.Red : value <= 25 ? Color.Orange : Color.Green);

export function weeklyTag(view?: Display) {
  if (!view) return;
  const value = remaining(view.data.week);
  const prefix = view.source === "cached" ? "快照 · " : view.manual ? "关联 · " : "";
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
  local,
  view,
  loading,
  checking,
  apps,
  warning,
}: {
  local?: boolean;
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
              <Meta.Label
                title="数据来源"
                text={sources[view.source] + (view.source === "cached" && view.manual ? " · 手动关联" : "")}
              />
              <Meta.Label title="读取时间" text={dateTime(d.readAt)} />
              {d.warning ? (
                <Meta.Label title="注意" text={{ value: d.warning, color: Color.Orange }} />
              ) : null}
              {view.source === "pool" ? (
                <Meta.Label title="仅供查看" text="可在 ⌘K 中关联到原生账号" />
              ) : null}
            </>
          ) : (
            <>
              <Meta.Label title="额度" text={loading ? "查询中…" : "尚无记录"} />
              <Meta.Label
                title="获取方式"
                text={local ? "切换到此账号后刷新" : "登录此账号后刷新，或关联面板数据"}
              />
            </>
          )}
          {warning ? <Meta.Label title="提示" text={warning} /> : null}
          {view?.source !== "pool" ? (
            <>
              <Meta.Separator />
              <Meta.Label
                title="Codex 路由"
                text={checking ? "核对中…" : local ? "独立模式 · 无 OpenCodex" : "OpenCodex 集成已关闭"}
              />
              {apps.map((app) => (
                <Meta.Label key={app} title="切换前请退出" text={{ value: app, color: Color.Orange }} />
              ))}
            </>
          ) : null}
        </Meta>
      }
    />
  );
}
