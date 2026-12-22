/**
 * 在非周期 Task 的全部实例交付完成后，同步结束 Task 的业务状态。
 */

import { expandOccurrenceRules } from "../../../utils/schedule-parser/output";
import { getUltimateDeliveries } from "../delivery/output";
import { readTasks, updateTask } from "./task-store";

/** 多个离散 DDL 必须全部确认；周期 Task 始终按实例确认，不结束整个系列。 */
export function completeNonRecurringTaskIfReady(userId: string, taskId: string): boolean {
  const task = readTasks(userId).find((item) => item.id === taskId);
  if (!task || task.status !== "pending" || task.timeRules.some((rule) => Boolean(rule.rrule))) {
    return false;
  }

  const starts = task.timeRules.map((rule) => rule.startAt).sort();
  if (starts.length === 0) return false;
  const startDate = starts[0].slice(0, 10);
  const endDate = starts[starts.length - 1].slice(0, 10);
  const expanded = expandOccurrenceRules({
    ownerType: "task",
    ownerId: task.id,
    timeRules: task.timeRules,
    rangeStart: `${startDate} 00:00`,
    rangeEnd: `${endDate} 23:59`,
  });
  if (expanded.errors.length > 0 || expanded.occurrences.length === 0) return false;

  const completedOccurrences = new Set(
    getUltimateDeliveries(userId, startDate, endDate)
      .filter((delivery) => delivery.ownerType === "task"
        && delivery.ownerId === task.id
        && delivery.status === "已完成")
      .map((delivery) => delivery.occurrenceId)
  );
  if (!expanded.occurrences.every((occurrence) => completedOccurrences.has(occurrence.occurrenceId))) {
    return false;
  }

  updateTask(userId, task.id, { status: "completed" });
  return true;
}

/** 撤销一个实例的完成确认后，重新打开非周期 Task。 */
export function reopenNonRecurringTask(userId: string, taskId: string): boolean {
  const task = readTasks(userId).find((item) => item.id === taskId);
  if (!task || task.status !== "completed" || task.timeRules.some((rule) => Boolean(rule.rrule))) return false;
  updateTask(userId, task.id, { status: "pending" });
  return true;
}
