/**
 * 将日程、任务与日期标记展开为指定时段内的具体时间线实例。
 */

import { getDisplayDeliveries, readEvents, readMarkers, readTasks } from "../schedule_tools/output";
import { expandDisplayOccurrences } from "../../utils/schedule-parser/output";
import { shiftDateKey, todayStr } from "../../utils/output";
import type { Event, Marker, Task } from "../schedule_tools/output";

export interface QueryRange {
  from: string;
  to: string;
  startMs: number;
  endMs: number;
}

export interface ScheduleItem {
  kind: "event" | "task" | "marker";
  id: string;
  occurrenceId: string;
  title: string;
  start: string;
  scheduledAt?: string;
  actualAt?: string;
  timeAccuracy?: "inferred" | "exact";
  end?: string;
  status?: string;
  description?: string;
  location?: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 7;

/** 项目日程与健康时间线统一采用 Asia/Shanghai 本地墙钟时间。 */
export function projectTimeToMs(value: string): number | null {
  const normalized = DATE_PATTERN.test(value) ? `${value} 00:00` : value;
  if (!TIME_PATTERN.test(normalized)) return null;
  const [year, month, day, hour, minute] = normalized.match(/\d+/g)!.map(Number);
  const utc = Date.UTC(year, month - 1, day, hour, minute) - SHANGHAI_OFFSET_MS;
  const check = new Date(utc + SHANGHAI_OFFSET_MS);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day || check.getUTCHours() !== hour || check.getUTCMinutes() !== minute) return null;
  return utc;
}

export function msToProjectTime(value: number): string {
  const date = new Date(value + SHANGHAI_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

export function parseQueryRange(args: Record<string, unknown>): QueryRange | null {
  if (args.date !== undefined && (args.from !== undefined || args.to !== undefined)) return null;
  let from: string;
  let to: string;
  if (args.date === undefined && args.from === undefined && args.to === undefined) {
    const today = todayStr();
    from = `${today} 00:00`;
    to = `${shiftDateKey(today, 1)} 00:00`;
  } else if (typeof args.date === "string" && DATE_PATTERN.test(args.date)) {
    from = `${args.date} 00:00`;
    to = `${shiftDateKey(args.date, 1)} 00:00`;
  } else if (typeof args.from === "string" && typeof args.to === "string") {
    from = args.from;
    to = args.to;
  } else {
    return null;
  }
  const startMs = projectTimeToMs(from);
  const endMs = projectTimeToMs(to);
  if (startMs === null || endMs === null || endMs <= startMs || endMs - startMs > MAX_RANGE_DAYS * 86_400_000) return null;
  return { from, to, startMs, endMs };
}

type Owner = Event | Task | Marker;

export function readScheduleTimeline(userId: string, range: QueryRange): ScheduleItem[] {
  const items: ScheduleItem[] = [];
  const owners: Array<{ kind: ScheduleItem["kind"]; values: Owner[] }> = [
    { kind: "event", values: readEvents(userId) },
    { kind: "task", values: readTasks(userId) },
    { kind: "marker", values: readMarkers(userId) },
  ];
  const corrections = getDisplayDeliveries(userId, shiftDateKey(range.from.slice(0, 10), -7), range.to.slice(0, 10))
    .filter(item => item.actualAt);
  for (const { kind, values } of owners) {
    for (const owner of values) {
      if ("status" in owner && owner.status === "cancelled") continue;
      const lookbackDays = kind === "event"
        ? Math.min(7, Math.max(1, Math.ceil(Math.max(...owner.timeRules.map((rule) =>
          "durationMinutes" in rule ? rule.durationMinutes ?? 0 : 0)) / 1440)))
        : 0;
      const expanded = expandDisplayOccurrences({
        ownerType: kind,
        ownerId: owner.id,
        timeRules: owner.timeRules,
        rangeStart: shiftDateKey(range.from.slice(0, 10), -lookbackDays),
        rangeEnd: range.to,
      }, corrections);
      for (const occurrence of expanded) {
        if ("status" in owner && owner.status === "completed" && owner.timeRules.some(rule => rule.rrule)
          && occurrence.scheduledAt > owner.updatedAt) continue;
        const startMs = projectTimeToMs(occurrence.displayAt);
        const endMs = kind === "event" ? projectTimeToMs(occurrence.displayEnd) : startMs;
        if (startMs === null || endMs === null) continue;
        if (kind === "event" ? endMs <= range.startMs || startMs >= range.endMs
          : startMs < range.startMs || startMs >= range.endMs) continue;
        items.push({
          kind,
          id: owner.id,
          occurrenceId: occurrence.occurrenceId,
          title: owner.title,
          start: occurrence.displayAt,
          ...(kind === "event" ? { end: occurrence.displayEnd } : {}),
          ...(occurrence.timeAccuracy ? { scheduledAt: occurrence.scheduledAt,
            actualAt: occurrence.displayAt, timeAccuracy: occurrence.timeAccuracy } : {}),
          ...("status" in owner ? { status: owner.status } : {}),
          ...(owner.description ? { description: owner.description } : {}),
          ...(owner.location ? { location: owner.location } : {}),
        });
      }
    }
  }
  return items.sort((a, b) => a.start.localeCompare(b.start) || a.kind.localeCompare(b.kind));
}
