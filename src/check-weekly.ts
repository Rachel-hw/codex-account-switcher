import { LocalStorage, environment, LaunchType, showHUD, type LaunchProps } from "@raycast/api";
import { parseSchedule, scheduleKey, shouldQuery, tickKey } from "./weekly";

type Props = LaunchProps<{ launchContext: { initializedVersion?: string } }>;

export default async function checkWeekly(props?: Props) {
  const schedule = parseSchedule(await LocalStorage.getItem<string>(scheduleKey));
  if (schedule.version && environment.launchType === LaunchType.Background) {
    await LocalStorage.setItem(tickKey, Date.now()).catch(() => {});
  }
  if (shouldQuery(schedule, props?.launchContext?.initializedVersion)) {
    const { sweep } = await import("./weeklyStore");
    await sweep(schedule);
  }
  if (environment.launchType === LaunchType.UserInitiated) {
    await showHUD(schedule.version ? "已检查，请在账号面板查看结果" : "请先在账号面板开启自动激活所有账号");
  }
}
