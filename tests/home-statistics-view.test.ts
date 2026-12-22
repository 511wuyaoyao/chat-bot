/**
 * 验证统计详情的日均、逐日明细及汇总同时展示。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StatisticsSnapshot } from "../src/debug-panel/contracts/output";
import { StatisticsView } from "../src/debug-panel/frontend/views/home/statistics-view";

test("统计页按日期对齐运动、睡眠、支出，并保留日均与汇总", () => {
  const snapshot: StatisticsSnapshot = {
    personId: "test", from: "2026-10-17", toExclusive: "2026-10-24", activitiesAvailable: true,
    sleep: { durationMinutes: 3000, recordCount: 7 },
    exercise: { durationMinutes: 600, recordCount: 5 },
    finance: { status: "ready", income: 500, expense: 300, billCount: 9, currency: "CNY" },
    daily: [
      { date: "2026-10-17", exerciseMinutes: 0, expense: 0, sleepMinutes: null },
      { date: "2026-10-18", exerciseMinutes: 30, expense: 10, sleepMinutes: 480 },
      { date: "2026-10-19", exerciseMinutes: 0, expense: 0, sleepMinutes: null },
      { date: "2026-10-20", exerciseMinutes: 60, expense: 20, sleepMinutes: 480 },
      { date: "2026-10-21", exerciseMinutes: 0, expense: 0, sleepMinutes: null },
      { date: "2026-10-22", exerciseMinutes: 60, expense: 70, sleepMinutes: 480 },
      { date: "2026-10-23", exerciseMinutes: 0, expense: 0, sleepMinutes: null },
    ],
    week: {
      from: "2026-10-17", toExclusive: "2026-10-24", elapsedDays: 7,
      sleep: { durationMinutes: 1440, recordCount: 5 }, sleepRecordedDays: 3,
      exercise: { durationMinutes: 150, recordCount: 3 },
      finance: { status: "ready", income: 200, expense: 100, billCount: 4, currency: "CNY" },
    },
  };
  const markup = renderToStaticMarkup(createElement(StatisticsView, {
    snapshot, loading: false, error: null, onBack: () => undefined, backButtonRef: { current: null },
  }));
  assert.equal((markup.match(/近七天 · 日均/g) ?? []).length, 3);
  assert.match(markup, /21\.4<small>分钟<\/small>/);
  assert.match(markup, /¥14\.29/);
  assert.match(markup, /8<small>小时<\/small>/);
  assert.match(markup, /有记录 · 3 天/);
  assert.match(markup, /本月收支/);
  assert.match(markup, /¥300\.00/);
  assert.match(markup, /¥500\.00/);
  assert.match(markup, /2026-10-17：¥0\.00/);
  assert.equal((markup.match(/class="report-column report-day"/g) ?? []).length, 7);
  assert.equal((markup.match(/class="report-cell /g) ?? []).length, 21);
  assert.match(markup, /2026-10-17：无记录/);
});
