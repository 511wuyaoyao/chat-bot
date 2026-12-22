/** 将电脑活动会话转换为现有 Schedule Record 的公开写入格式。 */

import { upsertDeviceRecords } from "../schedule_tools/output";
import type { ActivityRecordWriter, ActivitySession } from "./types";

const CATEGORY_LABELS: Record<NonNullable<ActivitySession["app"]["category"]>, string> = {
  gaming: "游戏",
  creative_work: "创作工作",
  development: "开发工作",
  work: "工作",
  meeting: "会议",
  media: "媒体",
  other: "其他",
};

export const scheduleLifeRecordWriter: ActivityRecordWriter = {
  write(userId: string, session: ActivitySession): void {
    const startAt = toScheduleTime(session.startAt);
    const endAt = toScheduleTime(session.endAt);
    upsertDeviceRecords(userId, [{
      activity: `[${CATEGORY_LABELS[session.app.category!]}] ${session.app.displayName}`,
      category: "other",
      occurredOn: startAt.slice(0, 10),
      startAt,
      endAt,
      timeAccuracy: "exact",
      evidence: `电脑监测：${session.evidence}；置信度=${session.confidence.toFixed(2)}`,
      sourceRef: session.sourceRef,
      description: `应用 ${session.app.executable}，前台 ${session.foregroundSeconds} 秒${session.inputSeconds === undefined ? "" : `，输入活跃 ${session.inputSeconds} 秒`}`,
    }]);
  },
};

function toScheduleTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid activity timestamp: ${value}`);
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const fields = new Map(parts.map((part) => [part.type, part.value]));
  return `${fields.get("year")}-${fields.get("month")}-${fields.get("day")} ${fields.get("hour")}:${fields.get("minute")}`;
}
