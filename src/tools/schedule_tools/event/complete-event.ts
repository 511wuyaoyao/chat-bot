/**
 * 在非周期 Event 的全部实例交付完成后同步业务状态，并在撤销确认时重新打开 Event。
 */

import { expandOccurrenceRules } from "../../../utils/schedule-parser/output";
import { getUltimateDeliveries } from "../delivery/output";
import { readEvents, updateEvent } from "./event-store";

/** 多个离散实例必须全部确认；周期 Event 的单次完成不结束整个系列。 */
export function completeNonRecurringEventIfReady(userId: string, eventId: string): boolean {
  const event = readEvents(userId).find((item) => item.id === eventId);
  if (!event || event.status !== "confirmed" || event.timeRules.some((rule) => Boolean(rule.rrule))) {
    return false;
  }

  const starts = event.timeRules.map((rule) => rule.startAt).sort();
  if (starts.length === 0) return false;
  const startDate = starts[0].slice(0, 10);
  const endDate = starts[starts.length - 1].slice(0, 10);
  const expanded = expandOccurrenceRules({
    ownerType: "event",
    ownerId: event.id,
    timeRules: event.timeRules,
    rangeStart: `${startDate} 00:00`,
    rangeEnd: `${endDate} 23:59`,
  });
  if (expanded.errors.length > 0 || expanded.occurrences.length === 0) return false;

  const completedOccurrences = new Set(
    getUltimateDeliveries(userId, startDate, endDate)
      .filter((delivery) => delivery.ownerType === "event"
        && delivery.ownerId === event.id
        && delivery.status === "已完成")
      .map((delivery) => delivery.occurrenceId)
  );
  if (!expanded.occurrences.every((occurrence) => completedOccurrences.has(occurrence.occurrenceId))) {
    return false;
  }

  updateEvent(userId, event.id, { status: "completed" });
  return true;
}

/** 撤销一个实例的完成确认后，重新打开非周期 Event。 */
export function reopenNonRecurringEvent(userId: string, eventId: string): boolean {
  const event = readEvents(userId).find((item) => item.id === eventId);
  if (!event || event.status !== "completed" || event.timeRules.some((rule) => Boolean(rule.rrule))) return false;
  updateEvent(userId, event.id, { status: "confirmed" });
  return true;
}
