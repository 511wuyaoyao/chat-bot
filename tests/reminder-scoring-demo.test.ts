/**
 * 验证过滤器排除无效事项，评分函数直接相加已有两条模型曲线。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { ProgressCheckinModel } from "../src/tools/schedule_tools/reminder/progress_checkin/output";
import { DeadlineDeliveryModel } from "../src/tools/schedule_tools/reminder/deadline_delivery/output";
import { filterReminders, scoreReminder } from "../src/tools/schedule_tools/reminder/output";
import type { ConfiguredReminder, ReminderFilterInput, ReminderModelConfig, ReminderScoreContext } from "../src/tools/schedule_tools/reminder/output";

const DAY_MS = 86_400_000;
const NOW = Date.parse("2026-11-23T10:00:00+08:00");
const PROGRESS: Extract<ReminderModelConfig, { type: "progress_checkin" }> = {
  type: "progress_checkin", targetIntervalDays: 7, flexDays: 2,
  escalationFactor: 0.5, urgencyMultiplier: 1.2,
};
const DEADLINE: Extract<ReminderModelConfig, { type: "deadline_delivery" }> = {
  type: "deadline_delivery", attentionWindowDays: 5, urgencyMultiplier: 0.8,
};

function reminder(models: ReminderModelConfig[], enabled = true): ConfiguredReminder {
  return {
    id: "rmd_test", ownerType: "task", ownerId: "task_test", reminderType: "configured",
    focus: "项目交付", enabled, revision: 1, models,
    createdAt: "2026-11-01 10:00", updatedAt: "2026-11-01 10:00",
  };
}

function input(models: ReminderModelConfig[]): ReminderFilterInput & ReminderScoreContext & { reminder: ConfiguredReminder } {
  return {
    reminder: reminder(models), ownerStatus: "pending", progressAnchorAtMs: NOW - 8 * DAY_MS,
    deadlineAtMs: NOW + 2 * DAY_MS, expiresAtMs: NOW + 2 * DAY_MS,
  };
}

test("过滤后直接相加两条 Reminder 模型曲线", () => {
  const candidate = filterReminders([input([PROGRESS, DEADLINE])], NOW)[0];
  const expectedProgress = new ProgressCheckinModel(PROGRESS).evaluate(NOW, NOW - DAY_MS).score;
  const expectedDeadline = new DeadlineDeliveryModel(DEADLINE).evaluate(NOW, NOW + 2 * DAY_MS).score;
  const result = scoreReminder(candidate.reminder, candidate, NOW);
  assert.equal(result.eligible, true);
  assert.equal(result.forced, false);
  assert.equal(result.score, (expectedProgress ?? 0) + (expectedDeadline ?? 0));
  assert.deepEqual(result.contributions.map((item) => item.score), [expectedProgress, expectedDeadline]);
});

test("Reminder 模型参数改变时间分", () => {
  const scoreOf = (models: ReminderModelConfig[]) => {
    const candidate = input(models);
    return scoreReminder(candidate.reminder, candidate, NOW).score ?? 0;
  };
  const base = scoreOf([PROGRESS]);
  assert.equal(scoreOf([{ ...PROGRESS, urgencyMultiplier: 2.4 }]), base * 2);
  assert.notEqual(scoreOf([{ ...PROGRESS, flexDays: 1 }]), base);
  assert.notEqual(scoreOf([{ ...PROGRESS, escalationFactor: 0.8 }]), base);
  assert.ok(scoreOf([{ ...PROGRESS, targetIntervalDays: 10 }]) < base);
  assert.ok(scoreOf([{ ...DEADLINE, attentionWindowDays: 1 }]) < scoreOf([DEADLINE]));
});

test("过滤器排除禁用、完成、取消和逾期事项", () => {
  const active = input([PROGRESS]);
  const filtered = filterReminders([
    active,
    { ...active, reminder: reminder([PROGRESS], false) },
    { ...active, ownerStatus: "completed" },
    { ...active, ownerStatus: "cancelled" },
    { ...active, expiresAtMs: NOW - 1 },
    { ...active, deadlineAtMs: NOW - 1 },
  ], NOW);
  assert.deepEqual(filtered, [active]);
});

test("强制边界独立标记，缺少周期锚点时报错", () => {
  const atDeadline = { ...input([DEADLINE]), deadlineAtMs: NOW, expiresAtMs: NOW };
  const forced = scoreReminder(atDeadline.reminder, atDeadline, NOW);
  assert.deepEqual({ eligible: forced.eligible, forced: forced.forced, score: forced.score },
    { eligible: true, forced: true, score: null });
  const missingAnchor = { ...input([PROGRESS]), progressAnchorAtMs: undefined };
  assert.throws(() => scoreReminder(missingAnchor.reminder, missingAnchor, NOW));
});
