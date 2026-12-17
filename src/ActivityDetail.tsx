import { Action, ActionPanel, Detail, Icon, LocalStorage } from "@raycast/api";
import { useEffect, useState } from "react";
import { activity, activityKey, Activity, bars, dayKey, formatCount, maxAge, period } from "./activity";
import { host } from "./host";
import { signedBinary } from "./mac";
import { Notice, Profile } from "./operations";
import { dateTime } from "./quota";
const Meta = Detail.Metadata;
type Records = Record<string, Activity>;
async function records(): Promise<Records> {
  try {
    return JSON.parse((await LocalStorage.getItem<string>(activityKey)) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

export function ActivityDetail({ profile }: { profile: Profile }) {
  const [data, setData] = useState<Activity>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const cancel = new AbortController();
    const signal = cancel.signal;
    setLoading(true);
    setError("");
    void (async () => {
      const cached = (await records())[profile.id];
      const now = Date.now();
      if (cached?.days?.length === 30 && cached.summary && dayKey(now) === dayKey(cached.at)) {
        if (signal.aborted) return;
        setData(cached);
        if (!refresh && now >= cached.at && now - cached.at < maxAge) return;
      }
      await host.guard();
      const result = await host.isolated(await signedBinary(), profile.id, { kind: "stats", signal });
      const view = activity(result);
      if (signal.aborted) return;
      setData(view);
      const saved = await records();
      if (!signal.aborted)
        await LocalStorage.setItem(activityKey, JSON.stringify({ ...saved, [profile.id]: view })).catch(
          () => {},
        );
    })()
      .catch((e) => {
        if (!signal.aborted) setError(e instanceof Notice ? e.message : "用量暂不可用，请按 ⌘R 重试");
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => cancel.abort();
  }, [profile.id, refresh]);
  const s = data?.summary;
  const unit = (n: number | undefined, u: string) => (n === undefined ? "未上报" : formatCount(n) + u);
  const markdown = data
    ? [
        "## 每日用量 · 最近 14 天",
        "```\n" + bars(data.days.slice(-14)) + "\n```",
        "按官方日期统计。缺失日不计入合计，右侧标明有数据的天数。",
        error,
      ].join("\n\n")
    : error || "正在读取账号用量…";
  return (
    <Detail
      navigationTitle={profile.label + " · Token 用量"}
      isLoading={loading}
      markdown={markdown}
      metadata={
        data && s ? (
          <Meta>
            <Meta.Label title="账号" text={profile.label} />
            <Meta.Label title="今日" text={formatCount(data.days.at(-1)?.tokens)} />
            <Meta.Label title="近 7 天" text={period(data.days, 7)} />
            <Meta.Label title="近 30 天" text={period(data.days, 30)} />
            <Meta.Separator />
            <Meta.Label title="累计 Token" text={formatCount(s.lifetime)} />
            <Meta.Label title="单日最高" text={formatCount(s.peak)} />
            <Meta.Label title="连续使用" text={unit(s.streak, " 天")} />
            <Meta.Label title="最长连续" text={unit(s.best, " 天")} />
            <Meta.Label title="最长任务" text={unit(s.longest, " 秒")} />
            <Meta.Separator />
            <Meta.Label title="读取时间" text={dateTime(data.at)} />
          </Meta>
        ) : undefined
      }
      actions={
        <ActionPanel>
          <Action
            title="刷新用量"
            icon={Icon.ArrowClockwise}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
            onAction={() => {
              if (!loading) setRefresh((n) => n + 1);
            }}
          />
        </ActionPanel>
      }
    />
  );
}
