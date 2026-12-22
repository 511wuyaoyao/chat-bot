/**
 * 查询当前最高分的语义提醒，并将进入结果的实例记入下一轮评分状态。
 */

import type { ToolHandler } from "../../../agent/tool-registry";
import { REMINDER_MESSAGES as M } from "../../../messages";
import { GET_TOP_REMINDERS_DEFINITION } from "../../../prompt/tools/schedule/reminder";
import { expandOccurrenceRules } from "../../../utils/schedule-parser/output";
import { nowLocal, shiftDateKey } from "../../../utils/time-utils";
import { getUltimateDeliveries } from "../delivery/output";
import { readEvents } from "../event/output";
import { readTasks } from "../task/output";
import { filterReminders } from "./filter/output";
import { readReminders, recordRankedReminders } from "./reminder-store";
import { reminderToolError } from "./tool-errors";
import { scoreReminder } from "./score-reminder";

const DISTURBANCE_DECAY_MS = 6 * 60 * 60 * 1000;

function localMs(value: string): number {
  const normalized = value.length === 10 ? `${value} 23:59` : value;
  return Date.parse(normalized.replace(" ", "T") + "+08:00");
}

export const getTopRemindersTool: ToolHandler = {
  definition: GET_TOP_REMINDERS_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const n = args.n;
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > 5) return { success: false, error: M.invalid };
    try {
      const nowMs = Date.now();
      const now = nowLocal(new Date(nowMs));
      const today = now.slice(0, 10);
      const from = shiftDateKey(today, -7);
      const to = shiftDateKey(today, 365);
      const tasks = new Map(readTasks(userId).map((owner) => [owner.id, owner]));
      const events = new Map(readEvents(userId).map((owner) => [owner.id, owner]));
      const reminders = new Map(readReminders(userId).filter((item) => item.reminderType === "configured")
        .map((item) => [item.id, item]));
      const deliveries = getUltimateDeliveries(userId, from, to);
      const completed = new Set(deliveries.filter(d => d.status === "已完成" || d.status === "未完成" || d.status === "已跳过").map(d => d.occurrenceId));
      const ids = new Map(deliveries.filter(d => d.status === "未提交" || d.status === "已提交").map(d => [d.occurrenceId, d.id]));
      const ranked = new Map<string, {
        reminderId: string; ownerType: "task" | "event"; ownerId: string; title: string;
        focus: string; occurrenceId: string; deliveryId?: string; scheduledAt: string; score: number; forced: boolean;
      }>();
      for (const reminder of reminders.values()) {
        if (reminder.reminderType !== "configured") continue;
        const owner = reminder.ownerType === "task" ? tasks.get(reminder.ownerId) : events.get(reminder.ownerId);
        if (!owner) continue;
        const expanded = expandOccurrenceRules({ ownerType: reminder.ownerType, ownerId: owner.id,
          timeRules: owner.timeRules, rangeStart: `${from} 00:00`, rangeEnd: `${to} 23:59` });
        for (const occurrence of expanded.occurrences.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))) {
          if (completed.has(occurrence.occurrenceId)) continue;
          const scheduledMs = localMs(occurrence.scheduledAt);
          const expiresAtMs = reminder.ownerType === "task" ? scheduledMs : localMs(occurrence.endsAt);
          if (!Number.isFinite(expiresAtMs)) continue;
          if (filterReminders([{ reminder, ownerStatus: owner.status, expiresAtMs,
            deadlineAtMs: reminder.ownerType === "task" ? scheduledMs : undefined }], nowMs).length === 0) continue;
          const result = scoreReminder(reminder, { progressAnchorAtMs: localMs(reminder.createdAt),
            deadlineAtMs: reminder.ownerType === "task" ? scheduledMs : undefined }, nowMs);
          if (!result.eligible) continue;
          const state = reminder.rankingState?.occurrenceId === occurrence.occurrenceId ? reminder.rankingState : undefined;
          const ageMs = state ? Math.max(0, nowMs - localMs(state.shownAt)) : 0;
          const penalty = 1 + (state?.shownCount ?? 0) * 2 * Math.exp(-ageMs / DISTURBANCE_DECAY_MS);
          const forced = result.forced && !state;
          const score = (result.forced ? 1000 : result.score ?? 0) / penalty;
          ranked.set(reminder.id, { reminderId: reminder.id, ownerType: reminder.ownerType, ownerId: owner.id,
            title: owner.title, focus: reminder.focus, occurrenceId: occurrence.occurrenceId,
            deliveryId: ids.get(occurrence.occurrenceId),
            scheduledAt: occurrence.scheduledAt, score, forced });
          break;
        }
      }
      const items = [...ranked.values()].sort((a, b) => Number(b.forced) - Number(a.forced) ||
        b.score - a.score || a.scheduledAt.localeCompare(b.scheduledAt) || a.reminderId.localeCompare(b.reminderId))
        .slice(0, n as number);
      recordRankedReminders(userId, items.map(({ reminderId, occurrenceId }) => ({ reminderId, occurrenceId })), now);
      return { success: true, items };
    } catch (error) { return { success: false, error: reminderToolError(error) }; }
  },
};
