/**
 * 日程查询的日期区间与时间规则匹配。
 * 只判断是否存在命中实例，避免为长跨度重复规则生成完整实例列表。
 */

import { rrulestr } from "rrule";
import type { TimeRule } from "./types";

export interface DateRange {
  fromDate: string;
  toDate: string;
}

export function parseDateRange(args: Record<string, unknown>): DateRange | null | "invalid" {
  const { fromDate, toDate } = args;
  if (fromDate === undefined && toDate === undefined) return null;
  if (typeof fromDate !== "string" || typeof toDate !== "string") return "invalid";
  const start = parseDate(fromDate);
  const end = parseDate(toDate);
  if (!start || !end || start.getTime() > end.getTime()) return "invalid";
  return { fromDate, toDate };
}

/** 查询区间按自然日闭区间匹配实例的开始时间。 */
export function matchesDateRange(timeRules: TimeRule[], range: DateRange): boolean {
  const lower = parseDate(range.fromDate)!;
  const upper = new Date(parseDate(range.toDate)!.getTime() + 86_399_999);
  return timeRules.some((rule) => hasOccurrence(rule, lower, upper));
}

/** 取每个 Marker 在筛选范围内最早的匹配实例，用于排序，不展开整个重复序列。 */
export function firstMarkerOccurrence(
  timeRules: TimeRule[],
  status: "upcoming" | "past" | "all",
  now: string,
  range: DateRange | null
): string | undefined {
  const rangeLower = range ? parseDate(range.fromDate)! : null;
  const rangeUpper = range ? new Date(parseDate(range.toDate)!.getTime() + 86_399_999) : null;
  let earliest: string | undefined;
  for (const rule of timeRules) {
    const current = parseProjectTime(rule.startAt.length > 10 ? now : now.slice(0, 10));
    if (!current) continue;
    const lower = rangeLower ?? parseProjectTime(rule.startAt)!;
    const upper = rangeUpper ?? parseProjectTime(rule.endAt)!;
    const match = firstOccurrence(rule,
      status === "upcoming" ? new Date(Math.max(lower.getTime(), current.getTime())) : lower,
      status === "past" ? new Date(Math.min(upper.getTime(), current.getTime() - 1)) : upper);
    if (match && (!earliest || match < earliest)) earliest = match;
  }
  return earliest;
}

export function matchesMarkerStatus(...args: Parameters<typeof firstMarkerOccurrence>): boolean {
  return firstMarkerOccurrence(...args) !== undefined;
}

function hasOccurrence(rule: TimeRule, lower: Date, upper: Date): boolean {
  return firstOccurrence(rule, lower, upper) !== undefined;
}

function firstOccurrence(rule: TimeRule, lower: Date, upper: Date): string | undefined {
  const start = parseProjectTime(rule.startAt);
  const end = parseProjectTime(rule.endAt);
  if (!start || !end) return;
  const from = new Date(Math.max(lower.getTime(), start.getTime()));
  const to = new Date(Math.min(upper.getTime(), end.getTime()));
  if (from > to) return;
  const included = (date: Date) => {
    const time = rule.startAt.length === 10 ? formatDate(date) : date.toISOString().slice(0, 16).replace("T", " ");
    return !rule.excludeDates?.includes(formatDate(date)) && !rule.excludeTimes?.includes(time) ? time : undefined;
  };
  if (!rule.rrule) return start >= from && start <= to ? included(start) : undefined;
  try {
    const sequence = rrulestr(rule.rrule, { dtstart: start });
    let candidate = sequence.after(new Date(from.getTime() - 1), false);
    while (candidate && candidate <= to) {
      const result = included(candidate);
      if (result) return result;
      candidate = sequence.after(candidate, false);
    }
  } catch {
    return;
  }
}

function parseDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || formatDate(date) !== value ? null : date;
}

function parseProjectTime(value: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(value);
  if (!match) return null;
  const day = parseDate(match[1]);
  if (!day) return null;
  const hour = Number(match[2] ?? 0);
  const minute = Number(match[3] ?? 0);
  const second = Number(match[4] ?? 0);
  if (hour > 23 || minute > 59 || second > 59) return null;
  return new Date(day.getTime() + ((hour * 60 + minute) * 60 + second) * 1000);
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
