import { Fragment } from "react";
import { Action, ActionPanel, Color, confirmAlert, Icon, List } from "@raycast/api";
import type { Profile } from "./operations";
import { dateTime } from "./quota";
import { status } from "./QuotaDetail";
import { cloudInterval, Schedule } from "./weekly";
const Meta = List.Item.Detail.Metadata;

export function WeeklyItem({
  profiles,
  schedule,
  tick,
  toggle,
  disabled,
  refresh,
}: {
  profiles: Profile[];
  schedule: Schedule;
  tick?: number;
  toggle: () => Promise<void>;
  disabled: boolean;
  refresh: () => void;
}) {
  const enabled = !!schedule.version;
  const next = tick ? tick + cloudInterval : undefined;
  const label = enabled ? "关闭自动激活所有账号" : "开启自动激活所有账号";
  async function change() {
    if (
      !enabled &&
      !(await confirmAlert({
        title: "为所有账号开启自动激活？",
        message:
          "包括今后新增的账号。每 4 小时联网查询全部额度，面板刷新额度时也会检查。逐账号确认周重置后，会向符合条件的账号发送一条真实消息，消耗少量额度。不会兑换重置卡。",
        primaryAction: { title: "开启自动激活" },
      }))
    )
      return;
    await toggle();
  }
  return (
    <List.Item
      id="weekly"
      title="自动激活所有账号"
      icon={enabled ? Icon.Bolt : Icon.BoltDisabled}
      accessories={[
        { tag: { value: enabled ? "已开启" : "已关闭", color: enabled ? Color.Green : Color.SecondaryText } },
      ]}
      detail={
        <List.Item.Detail
          metadata={
            <Meta>
              <Meta.Label title="适用范围" text="所有现有及新增账号" />
              <Meta.Label title="后台查询全部额度" text="每 4 小时" />
              <Meta.Label title="消息发送" text="按各自的周额度独立判断" />
              {enabled ? (
                <>
                  <Meta.Separator />
                  <Meta.Label title="上次后台运行" text={tick ? dateTime(tick) : "尚无记录"} />
                  <Meta.Label
                    title="上次完整查询"
                    text={schedule.lastFull ? dateTime(schedule.lastFull) : "尚无记录"}
                  />
                  <Meta.Label title="预计下次后台查询" text={next ? dateTime(next) : "等待后台运行"} />
                  {profiles.map(({ id, label }) => {
                    const p = schedule.plans[id];
                    return (
                      <Fragment key={id}>
                        <Meta.Separator />
                        <Meta.Label title={label} text={p ? status[p.status] : "等待首次检查"} />
                        {p?.next ? <Meta.Label title="每周重置" text={dateTime(p.next)} /> : null}
                        {p?.sentAt ? <Meta.Label title="上次激活消息" text={dateTime(p.sentAt)} /> : null}
                      </Fragment>
                    );
                  })}
                </>
              ) : (
                <Meta.Label title="开启方式" text="回车确认 · 将消耗少量额度" />
              )}
            </Meta>
          }
        />
      }
      actions={
        disabled ? undefined : (
          <ActionPanel>
            <Action title={label} onAction={change} icon={enabled ? Icon.BoltDisabled : Icon.Bolt} />
            <Action
              title="刷新账号和额度"
              icon={Icon.ArrowClockwise}
              shortcut={{ modifiers: ["cmd"], key: "r" }}
              onAction={refresh}
            />
          </ActionPanel>
        )
      }
    />
  );
}
