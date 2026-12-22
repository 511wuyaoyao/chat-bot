/** 验证日历统计对上海日期窗口与已确认行为时段的裁剪。 */

import assert from "node:assert/strict";
import test from "node:test";
import { recentSevenDayWindow, summarizeConfirmedActivities, summarizeDailyActivities } from "../src/debug-panel/backend/statistics-browser";

test("日均窗口始终为含今天的最近七个上海自然日", () => {
  assert.deepEqual(recentSevenDayWindow("2026-10-19"), {
    from: "2026-10-13", toExclusive: "2026-10-20", elapsedDays: 7,
  });
  assert.deepEqual(recentSevenDayWindow("2026-10-24"), {
    from: "2026-10-18", toExclusive: "2026-10-25", elapsedDays: 7,
  });
  assert.deepEqual(recentSevenDayWindow("2026-10-25"), {
    from: "2026-10-19", toExclusive: "2026-10-26", elapsedDays: 7,
  });
});

test("跨窗口边界只累计近七天内的睡眠和运动时长", () => {
  const result = summarizeConfirmedActivities([
    { category: "sleep", verificationStatus: "confirmed", startAt: "2026-10-17 23:00", endAt: "2026-10-18 07:00" },
    { category: "exercise", verificationStatus: "confirmed", startAt: "2026-10-24 23:30", endAt: "2026-10-25 00:30" },
    { category: "sleep", verificationStatus: "unverified", startAt: "2026-10-20 00:00", endAt: "2026-10-20 08:00" },
    { category: "exercise", verificationStatus: "rejected", startAt: "2026-10-21 18:00", endAt: "2026-10-21 19:00" },
    { category: "other", verificationStatus: "confirmed", startAt: "2026-10-22 12:00", endAt: "2026-10-22 13:00" },
  ], "2026-10-18", "2026-10-25");
  assert.deepEqual(result, {
    sleep: { durationMinutes: 420, recordCount: 1 },
    exercise: { durationMinutes: 30, recordCount: 1 },
    sleepRecordedDays: 1,
  });
});

test("睡眠按醒来日去重，有记录的日期才参与近七天平均", () => {
  const result = summarizeConfirmedActivities([
    { category: "sleep", verificationStatus: "confirmed", startAt: "2026-10-18 23:00", endAt: "2026-10-19 07:00" },
    { category: "sleep", verificationStatus: "confirmed", startAt: "2026-10-19 23:00", endAt: "2026-10-20 07:00" },
    { category: "sleep", verificationStatus: "confirmed", startAt: "2026-10-20 14:00", endAt: "2026-10-20 15:00" },
    { category: "sleep", verificationStatus: "confirmed", startAt: "2026-10-22 22:00", endAt: "2026-10-23 06:00" },
    { category: "sleep", verificationStatus: "unverified", startAt: "2026-10-21 00:00", endAt: "2026-10-21 07:00" },
  ], "2026-10-19", "2026-10-25");
  assert.equal(result.sleep.durationMinutes, 1440);
  assert.equal(result.sleepRecordedDays, 3);
  assert.equal(result.sleep.durationMinutes / result.sleepRecordedDays, 480);
});

test("逐日运动跨午夜分摊，睡眠归属醒来日并保留缺记录空位", () => {
  const days = summarizeDailyActivities([
    { category: "exercise", verificationStatus: "confirmed", startAt: "2026-10-19 23:30", endAt: "2026-10-20 00:30" },
    { category: "sleep", verificationStatus: "confirmed", startAt: "2026-10-19 23:00", endAt: "2026-10-20 07:00" },
  ], "2026-10-19", "2026-10-26");
  assert.deepEqual(days.slice(0, 3), [
    { exerciseMinutes: 30, sleepMinutes: null },
    { exerciseMinutes: 30, sleepMinutes: 480 },
    { exerciseMinutes: 0, sleepMinutes: null },
  ]);
});
