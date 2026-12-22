/**
 * 把一次性 Record 映射为周历时间轴内的未知时刻区块、边界短条或跨日时段块。
 */

import { CALENDAR_MESSAGES } from "../../../../messages";
import type { ScheduleRecordItem } from "../../types";

export interface RecordCalendarItem {
  key: string;
  sourceId: string;
  type: "record";
  dateKey: string;
  title: string;
  timeLabel: string;
  detailTimeLabel: string;
  hasTime: boolean;
  startMinutes: number;
  durationMinutes: number;
  isPast: boolean;
  description?: string;
  evidence: string;
  origin: ScheduleRecordItem["origin"];
  category: ScheduleRecordItem["category"];
  verificationStatus: ScheduleRecordItem["verificationStatus"];
  timeAccuracy: ScheduleRecordItem["timeAccuracy"];
}

const DAY_MS = 24 * 60 * 60_000;
const MINUTE_MS = 60_000;

export function expandRecordOccurrences(
  records: ScheduleRecordItem[],
  firstDateKey: string,
  lastDateKey: string
): RecordCalendarItem[] {
  const firstDay = dateStart(firstDateKey);
  const lastDay = dateStart(lastDateKey);
  if (firstDay === null || lastDay === null || lastDay < firstDay) return [];
  const items: RecordCalendarItem[] = [];
  for (const record of records) {
    if (record.verificationStatus === "rejected") continue;
    const start = record.startAt ? dateTimeMs(record.startAt) : null;
    const end = record.endAt ? dateTimeMs(record.endAt) : null;
    if ((record.startAt && start === null) || (record.endAt && end === null)) continue;
    if (start !== null && end !== null && end < start) continue;

    const detailTimeLabel = record.startAt && record.endAt
      ? CALENDAR_MESSAGES.recordTimeRange(record.startAt, record.endAt)
      : record.startAt
        ? CALENDAR_MESSAGES.recordStartedAt(record.startAt)
        : record.endAt
          ? CALENDAR_MESSAGES.recordEndedAt(record.endAt)
          : record.occurredOn;
    const base = {
      sourceId: record.id,
      type: "record" as const,
      title: record.activity,
      detailTimeLabel,
      isPast: true,
      description: record.description,
      evidence: record.evidence,
      origin: record.origin,
      category: record.category,
      verificationStatus: record.verificationStatus,
      timeAccuracy: record.timeAccuracy,
    };

    if (start !== null && end !== null && end > start) {
      const firstSegment = Math.max(dayStart(start), firstDay);
      const finalSegment = Math.min(dayStart(end), lastDay);
      for (let day = firstSegment; day <= finalSegment; day += DAY_MS) {
        const segmentStart = Math.max(start, day);
        const segmentEnd = Math.min(end, day + DAY_MS);
        if (segmentEnd <= segmentStart) continue;
        const dateKey = dateKeyFromMs(day);
        const startMinutes = Math.floor((segmentStart - day) / MINUTE_MS);
        const endMinutes = Math.ceil((segmentEnd - day) / MINUTE_MS);
        items.push({
          ...base,
          key: `record:${record.id}:${dateKey}`,
          dateKey,
          timeLabel: CALENDAR_MESSAGES.recordTimeRange(minuteLabel(startMinutes), minuteLabel(endMinutes)),
          hasTime: true,
          startMinutes,
          durationMinutes: Math.max(1, endMinutes - startMinutes),
        });
      }
      continue;
    }

    const anchor = start ?? end;
    const dateKey = anchor === null ? record.occurredOn : dateKeyFromMs(anchor);
    if (dateKey < firstDateKey || dateKey > lastDateKey) continue;
    const hasTime = anchor !== null;
    const time = hasTime ? minuteLabel(Math.floor((anchor - dayStart(anchor)) / MINUTE_MS)) : "";
    items.push({
      ...base,
      key: `record:${record.id}:${dateKey}`,
      dateKey,
      timeLabel: start !== null ? CALENDAR_MESSAGES.recordStartedAt(time)
        : end !== null ? CALENDAR_MESSAGES.recordEndedAt(time) : CALENDAR_MESSAGES.recordTimeUnknown,
      hasTime,
      startMinutes: hasTime ? Math.floor((anchor - dayStart(anchor)) / MINUTE_MS) : 0,
      durationMinutes: 0,
    });
  }
  return items;
}

function dateStart(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return dateKeyFromMs(ms) === value ? ms : null;
}

function dateTimeMs(value: string): number | null {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})$/.exec(value);
  if (!match || dateStart(match[1]) === null) return null;
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  if (hour > 23 || minute > 59) return null;
  return dateStart(match[1])! + hour * 60 * MINUTE_MS + minute * MINUTE_MS;
}

function dayStart(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

function dateKeyFromMs(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function minuteLabel(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
