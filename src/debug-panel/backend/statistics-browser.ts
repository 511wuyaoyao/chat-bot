/**
 * 从本地账本与已确认时段记录生成日历下层统计快照，不触发网络同步。
 */

import fs from "node:fs";
import path from "node:path";
import { getAccountingReport } from "../../tools/accounting_tools/output";
import { readRecords } from "../../tools/schedule_tools/output";
import { logger, shiftDateKey, todayStr } from "../../utils/output";
import type { ScheduleRecordItem, StatisticsActivitySummary, StatisticsFinanceSummary, StatisticsSnapshot } from "../contracts/output";

type ActivityRecord = Pick<ScheduleRecordItem, "category" | "verificationStatus" | "startAt" | "endAt">;

export function getHomeStatistics(personId: string): StatisticsSnapshot {
  const today = todayStr();
  const from = shiftDateKey(today, -6);
  const toExclusive = shiftDateKey(today, 1);
  const recentWindow = recentSevenDayWindow(today);
  let activitiesAvailable = true;
  let sleep: StatisticsActivitySummary = { durationMinutes: 0, recordCount: 0 };
  let exercise: StatisticsActivitySummary = { durationMinutes: 0, recordCount: 0 };
  let weekSleep: StatisticsActivitySummary = { durationMinutes: 0, recordCount: 0 };
  let weekExercise: StatisticsActivitySummary = { durationMinutes: 0, recordCount: 0 };
  let sleepRecordedDays = 0;
  const daily: StatisticsSnapshot["daily"] = Array.from({ length: 7 }, (_, index) => ({
    date: shiftDateKey(from, index), exerciseMinutes: null, expense: null, sleepMinutes: null,
  }));
  try {
    const records = readRecords(personId);
    const recent = summarizeConfirmedActivities(records, from, toExclusive);
    ({ sleep, exercise } = recent);
    weekSleep = sleep;
    weekExercise = exercise;
    sleepRecordedDays = recent.sleepRecordedDays;
    const activityDays = summarizeDailyActivities(records, from, toExclusive);
    daily.forEach((day, index) => {
      day.exerciseMinutes = activityDays[index].exerciseMinutes;
      day.sleepMinutes = activityDays[index].sleepMinutes;
    });
  } catch (error) {
    activitiesAvailable = false;
    logger.warn("读取统计时段记录失败", { personId, error: String(error) });
  }

  const mirror = path.resolve(process.cwd(), "data", personId, "accounting", "yimu", "yimu.sqlite");
  const hasMirror = fs.existsSync(mirror);
  const readFinance = (period: "month" | "recent"): StatisticsFinanceSummary => {
    const summary: StatisticsFinanceSummary = {
      status: "empty", income: null, expense: null, billCount: 0, currency: "CNY",
    };
    if (!hasMirror) return summary;
    try {
      const report = getAccountingReport(personId, {
        period: period === "recent" ? "all" : "month", date: today,
        fromDate: period === "recent" ? recentWindow.from : undefined,
        throughDate: period === "recent" ? today : undefined, topN: 1,
      });
      if (report.sourceCursor > 0 || report.totals.count > 0) {
        summary.status = "ready";
        summary.income = report.totals.income;
        summary.expense = report.totals.expense;
        summary.billCount = report.totals.count;
      }
    } catch (error) {
      summary.status = "unavailable";
      logger.warn("读取统计账本失败", { personId, period, error: String(error) });
    }
    return summary;
  };
  if (hasMirror) {
    for (const day of daily) {
      try {
        const report = getAccountingReport(personId, { period: "day", date: day.date, topN: 1 });
        if (report.sourceCursor > 0 || report.totals.count > 0) day.expense = report.totals.expense;
      } catch (error) {
        logger.warn("读取每日统计账本失败", { personId, date: day.date, error: String(error) });
      }
    }
  }
  return {
    personId, from, toExclusive, activitiesAvailable, sleep, exercise, daily,
    finance: readFinance("month"),
    week: { ...recentWindow, sleep: weekSleep, sleepRecordedDays, exercise: weekExercise, finance: readFinance("recent") },
  };
}

/** 运动按实际发生的日期分摊时长；睡眠归属醒来日，缺记录保留 null。 */
export function summarizeDailyActivities(records: ActivityRecord[], from: string, toExclusive: string) {
  const days = Array.from({ length: 7 }, (_, index) => shiftDateKey(from, index));
  const result = days.map(() => ({ exerciseMinutes: 0, sleepMinutes: null as number | null }));
  const rangeStart = Date.parse(`${from}T00:00:00+08:00`);
  const rangeEnd = Date.parse(`${toExclusive}T00:00:00+08:00`);
  for (const record of records) {
    if (record.verificationStatus !== "confirmed" || !record.startAt || !record.endAt) continue;
    if (record.category !== "exercise" && record.category !== "sleep") continue;
    const start = Date.parse(`${record.startAt.replace(" ", "T")}:00+08:00`);
    const end = Date.parse(`${record.endAt.replace(" ", "T")}:00+08:00`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const clippedStart = Math.max(start, rangeStart);
    const clippedEnd = Math.min(end, rangeEnd);
    if (clippedEnd <= clippedStart) continue;
    if (record.category === "sleep") {
      const wakeDay = new Date(clippedEnd - 1 + 8 * 60 * 60_000).toISOString().slice(0, 10);
      const index = days.indexOf(wakeDay);
      if (index >= 0) result[index].sleepMinutes = (result[index].sleepMinutes ?? 0) + (clippedEnd - clippedStart) / 60_000;
      continue;
    }
    days.forEach((date, index) => {
      const dayStart = Date.parse(`${date}T00:00:00+08:00`);
      const dayEnd = dayStart + 86_400_000;
      result[index].exerciseMinutes += Math.max(0, Math.min(clippedEnd, dayEnd) - Math.max(clippedStart, dayStart)) / 60_000;
    });
  }
  return result.map((day) => ({ exerciseMinutes: Math.round(day.exerciseMinutes), sleepMinutes: day.sleepMinutes === null ? null : Math.round(day.sleepMinutes) }));
}

/** 最近七个上海自然日（含今天）作为日均窗口。 */
export function recentSevenDayWindow(today: string) {
  return { from: shiftDateKey(today, -6), toExclusive: shiftDateKey(today, 1), elapsedDays: 7 };
}

/** 统计指定上海日期窗口内的时长交集；未确认或缺少完整时段的记录不计入。 */
export function summarizeConfirmedActivities(records: ActivityRecord[], from: string, toExclusive: string) {
  const rangeStart = Date.parse(`${from}T00:00:00+08:00`);
  const rangeEnd = Date.parse(`${toExclusive}T00:00:00+08:00`);
  const totals = {
    sleep: { durationMinutes: 0, recordCount: 0 },
    exercise: { durationMinutes: 0, recordCount: 0 },
  };
  const sleepDays = new Set<string>();
  for (const record of records) {
    if (record.verificationStatus !== "confirmed" || !record.startAt || !record.endAt) continue;
    if (record.category !== "sleep" && record.category !== "exercise") continue;
    const start = Date.parse(`${record.startAt.replace(" ", "T")}:00+08:00`);
    const end = Date.parse(`${record.endAt.replace(" ", "T")}:00+08:00`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const overlap = Math.max(0, Math.min(end, rangeEnd) - Math.max(start, rangeStart));
    if (overlap === 0) continue;
    totals[record.category].durationMinutes += overlap / 60_000;
    totals[record.category].recordCount += 1;
    if (record.category === "sleep") {
      // 一次跨午夜睡眠归属醒来日；同日多段睡眠只占一个平均日。
      const wakeDay = new Date(Math.min(end, rangeEnd) - 1 + 8 * 60 * 60_000).toISOString().slice(0, 10);
      sleepDays.add(wakeDay);
    }
  }
  totals.sleep.durationMinutes = Math.round(totals.sleep.durationMinutes);
  totals.exercise.durationMinutes = Math.round(totals.exercise.durationMinutes);
  return { ...totals, sleepRecordedDays: sleepDays.size };
}
