/**
 * 过滤禁用、已完成、已取消和逾期的语义 Reminder 实例。
 */

export interface ReminderFilterInput {
  reminder: { reminderType: "configured"; ownerType: "task" | "event"; enabled: boolean };
  ownerStatus: "pending" | "confirmed" | "completed" | "cancelled";
  expiresAtMs: number;
  deadlineAtMs?: number;
}

/** 保留调用方扩展字段，方便过滤后直接传给模型评分入口。 */
export function filterReminders<T extends ReminderFilterInput>(
  inputs: readonly T[],
  nowMs: number
): T[] {
  if (!Number.isFinite(nowMs)) throw new RangeError("提醒过滤需要有效的当前时间");
  return inputs.filter((input) => {
    if (!Number.isFinite(input.expiresAtMs) ||
        (input.deadlineAtMs !== undefined && !Number.isFinite(input.deadlineAtMs))) {
      throw new RangeError("提醒过滤需要有效的实例失效时刻");
    }
    const { reminder } = input;
    if (!reminder.enabled ||
        (reminder.ownerType === "task" && input.ownerStatus !== "pending") ||
        (reminder.ownerType === "event" && input.ownerStatus !== "confirmed")) return false;
    const expiresAtMs = input.deadlineAtMs === undefined
      ? input.expiresAtMs : Math.min(input.expiresAtMs, input.deadlineAtMs);
    return nowMs <= expiresAtMs;
  });
}
