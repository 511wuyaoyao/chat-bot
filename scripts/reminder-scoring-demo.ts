/**
 * 固定场景先过滤事项，再展示两条既有语义曲线的直接加法。
 */

import { filterReminders, scoreReminder } from "../src/tools/schedule_tools/reminder/output";
import type { ConfiguredReminder, ReminderFilterInput, ReminderModelConfig, ReminderScoreContext } from "../src/tools/schedule_tools/reminder/output";

const dayMs = 86_400_000;
const nowMs = Date.parse("2026-11-23T10:00:00+08:00");

function reminder(id: string, ownerId: string, models: ReminderModelConfig[]): ConfiguredReminder {
  return {
    id, ownerType: "task", ownerId, reminderType: "configured", focus: id,
    enabled: true, revision: 1, createdAt: "2026-11-01 10:00", updatedAt: "2026-11-01 10:00", models,
  };
}

type Example = ReminderFilterInput & ReminderScoreContext & { reminder: ConfiguredReminder };
const examples: Example[] = [
  {
    reminder: reminder("project", "task-project", [
      { type: "progress_checkin", targetIntervalDays: 7, flexDays: 2, escalationFactor: 0.5, urgencyMultiplier: 1.2 },
      { type: "deadline_delivery", attentionWindowDays: 5, urgencyMultiplier: 0.8 },
    ]),
    ownerStatus: "pending", progressAnchorAtMs: nowMs - 8 * dayMs,
    deadlineAtMs: nowMs + 2 * dayMs, expiresAtMs: nowMs + 2 * dayMs,
  },
  {
    reminder: reminder("job", "task-job", [
      { type: "deadline_delivery", attentionWindowDays: 5, urgencyMultiplier: 0.8 },
    ]),
    ownerStatus: "pending", deadlineAtMs: nowMs + dayMs, expiresAtMs: nowMs + dayMs,
  },
  {
    reminder: reminder("overdue", "task-overdue", [
      { type: "progress_checkin", targetIntervalDays: 7, flexDays: 2, escalationFactor: 0.5, urgencyMultiplier: 1 },
    ]),
    ownerStatus: "pending", progressAnchorAtMs: nowMs - 8 * dayMs, expiresAtMs: nowMs - dayMs,
  },
];

const eligible = filterReminders(examples, nowMs);
const scores = eligible.map((item) => ({ reminderId: item.reminder.id, ...scoreReminder(item.reminder, item, nowMs) }));
process.stdout.write(`${JSON.stringify({ now: "2026-11-23 10:00", filteredOut: examples.length - eligible.length, scores }, null, 2)}\n`);
