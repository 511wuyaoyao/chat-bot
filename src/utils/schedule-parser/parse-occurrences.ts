/**
 * 将多条一次性或 RFC 5545 时间规则展开并合并为稳定的日程实例。
 * 前端日历与 schedule_tools/delivery 的交付生成共用本模块，保证 occurrenceId 逐字一致。
 */

import { rrulestr } from "rrule";
import type {
  ExpandOccurrenceRulesInput,
  OccurrenceConflict,
  OccurrenceParseError,
  OccurrenceParseResult,
  ParsedOccurrence,
  ScheduleTimeRule,
  TimeRuleSetKind,
} from "./types";

const PROJECT_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

interface ParsedProjectTime {
  date: Date;
  hasTime: boolean;
}

export function classifyTimeRules(timeRules: ScheduleTimeRule[]): TimeRuleSetKind {
  if (timeRules.some((rule) => Boolean(rule.rrule))) return "recurring";
  return timeRules.length <= 1 ? "single" : "multi-instance";
}

export function expandOccurrenceRules(input: ExpandOccurrenceRulesInput): OccurrenceParseResult {
  const occurrences = new Map<string, ParsedOccurrence>();
  const conflicts: OccurrenceConflict[] = [];
  const errors: OccurrenceParseError[] = [];
  const rangeStart = parseProjectTime(input.rangeStart);
  const rangeEnd = parseProjectTime(input.rangeEnd);

  if (!rangeStart || !rangeEnd || rangeEnd.date.getTime() < rangeStart.date.getTime()) {
    return { kind: classifyTimeRules(input.timeRules), occurrences: [], conflicts: [], errors: [{ code: "invalid_range" }] };
  }

  input.timeRules.forEach((rule, ruleIndex) => {
    const expanded = expandRule(rule, ruleIndex, rangeStart.date, rangeEnd.date, errors);
    const sourceHasTime = parseProjectTime(rule.startAt)?.hasTime ?? true;
    for (const scheduledDate of expanded) {
      const scheduledAt = formatProjectTime(scheduledDate, sourceHasTime);
      if (rule.excludeDates?.includes(scheduledAt.slice(0, 10))) continue;
      if (rule.excludeTimes?.includes(scheduledAt)) continue;

      const durationMinutes = input.ownerType === "event" ? Math.max(1, rule.durationMinutes ?? 1) : 0;
      const suffix = rule.movedFrom ? `:from:${rule.movedFrom}` : "";
      const occurrenceId = `${input.ownerType}:${input.ownerId}:${scheduledAt}${suffix}`;
      const existing = occurrences.get(occurrenceId);
      if (!existing) {
        occurrences.set(occurrenceId, {
          occurrenceId,
          ownerType: input.ownerType,
          ownerId: input.ownerId,
          scheduledAt,
          endsAt: formatProjectTime(new Date(scheduledDate.getTime() + durationMinutes * 60_000), true),
          durationMinutes,
          sourceRuleIndexes: [ruleIndex],
        });
        continue;
      }

      existing.sourceRuleIndexes.push(ruleIndex);
      if (input.ownerType === "event" && existing.durationMinutes !== durationMinutes) {
        conflicts.push({
          code: "duration_mismatch",
          scheduledAt,
          sourceRuleIndexes: [...existing.sourceRuleIndexes],
          durationMinutes: [...new Set([existing.durationMinutes, durationMinutes])],
        });
      }
    }
  });

  return {
    kind: classifyTimeRules(input.timeRules),
    occurrences: [...occurrences.values()].sort((left, right) => left.scheduledAt.localeCompare(right.scheduledAt)),
    conflicts,
    errors,
  };
}

/** 周历与行为时间线共用显示时间。原实例键和计划边界留给交付扫描使用。 */
export function expandDisplayOccurrences(input: ExpandOccurrenceRulesInput, corrections: ReadonlyArray<{
  occurrenceId: string; ownerId: string; status: string; scheduledAt: string; actualAt?: string;
  timeAccuracy?: "exact" | "inferred";
}> = []) {
  const { occurrences } = expandOccurrenceRules(input);
  const end = input.rangeEnd.length === 10 ? `${input.rangeEnd} 00:00` : input.rangeEnd;
  const byId = new Map<string, typeof corrections[number]>();
  if (input.ownerType !== "marker") for (const item of corrections) {
    if (item.ownerId !== input.ownerId || item.status !== "已完成" || !item.actualAt) continue;
    byId.set(item.occurrenceId, item);
    if (item.actualAt < input.rangeStart || item.actualAt > end ||
      (item.scheduledAt >= input.rangeStart && item.scheduledAt <= end)) continue;
    const original = expandOccurrenceRules({ ...input, rangeStart: item.scheduledAt, rangeEnd: item.scheduledAt })
      .occurrences.find(entry => entry.occurrenceId === item.occurrenceId);
    if (original) occurrences.push(original);
  }
  return occurrences.map(item => {
    const correction = byId.get(item.occurrenceId);
    const actual = correction?.actualAt && parseProjectTime(correction.actualAt);
    const displayAt = actual ? correction!.actualAt! : item.scheduledAt;
    const displayEnd = actual
      ? formatProjectTime(new Date(actual.date.getTime() + item.durationMinutes * 60000), true) : item.endsAt;
    return { ...item, displayAt, displayEnd, timeAccuracy: correction?.timeAccuracy };
  }).filter(item => !byId.has(item.occurrenceId) || (item.displayAt >= input.rangeStart && item.displayAt <= end))
    .sort((a, b) => a.displayAt.localeCompare(b.displayAt));
}

export function isOccurrenceOverdue(occurrence: ParsedOccurrence, comparisonAt: string): boolean {
  if (occurrence.ownerType === "marker") return false;
  const comparison = parseProjectTime(comparisonAt);
  const boundary = parseProjectTime(occurrence.ownerType === "event" ? occurrence.endsAt : occurrence.scheduledAt);
  return Boolean(comparison && boundary && boundary.date.getTime() <= comparison.date.getTime());
}

function expandRule(
  rule: ScheduleTimeRule,
  ruleIndex: number,
  rangeStart: Date,
  rangeEnd: Date,
  errors: OccurrenceParseError[]
): Date[] {
  const startAt = parseProjectTime(rule.startAt);
  const endAt = parseProjectTime(rule.endAt);
  if (!startAt || !endAt || endAt.date.getTime() < startAt.date.getTime()) {
    errors.push({ code: "invalid_rule_time", ruleIndex });
    return [];
  }

  const lower = new Date(Math.max(rangeStart.getTime(), startAt.date.getTime()));
  const upper = new Date(Math.min(rangeEnd.getTime(), endAt.date.getTime()));
  if (upper.getTime() < lower.getTime()) return [];
  if (!rule.rrule) return startAt.date >= lower && startAt.date <= upper ? [startAt.date] : [];

  try {
    return rrulestr(rule.rrule, { dtstart: startAt.date }).between(lower, upper, true);
  } catch {
    errors.push({ code: "invalid_rrule", ruleIndex });
    return [];
  }
}

function parseProjectTime(value: string): ParsedProjectTime | null {
  const match = PROJECT_TIME_PATTERN.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  if (
    date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day) || date.getUTCHours() !== Number(hour) ||
    date.getUTCMinutes() !== Number(minute)
  ) return null;
  return { date, hasTime: match[4] !== undefined };
}

function formatProjectTime(date: Date, hasTime: boolean): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  return hasTime ? `${day} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}` : day;
}
