/** 前端和 Agent 共用的单实例操作与宿主状态同步。 */
import { DELIVERY_MESSAGES } from "../../messages";
import { nowLocal, shiftProjectMinutes } from "../../utils/output";
import { expandOccurrenceRules } from "../../utils/schedule-parser/output";
import type { TimeRule } from "./types";
import { readEvents, updateEvent, completeNonRecurringEventIfReady, reopenNonRecurringEvent } from "./event/output";
import { readTasks, updateTask, completeNonRecurringTaskIfReady, reopenNonRecurringTask } from "./task/output";
import { appendCalendarChange, buildDeliveryId, completeUltimateDeliveriesForOwner, DeliveryStoreError,
  findUltimateDelivery, replaceUltimateDelivery, setUltimateDeliveryCompletion, updateDeliveryStatus,
  markUltimateDeliveryIncomplete,
  pendingCalendarChanges, correctActualTime,
  type CalendarChange, type ReminderDelivery } from "./delivery/output";

type Origin = CalendarChange["source"];

/** 前端已执行的操作合并为一条用户消息，保留本次交付和操作时间。 */
export function calendarUserMessage(changes: CalendarChange[]) {
  return DELIVERY_MESSAGES.calendarContext + "\n" + JSON.stringify({
    count: changes.length,
    changes: changes.slice(-100).map(({ title, ownerType, action, deliveryId, nextId, before, after, changedAt, actualAt, timeAccuracy }) =>
      ({ title: title.slice(0, 100), ownerType, action, result: DELIVERY_MESSAGES.changeActions[action],
        deliveryId: nextId ?? deliveryId, before, after, changedAt, actualAt, timeAccuracy })),
  });
}

/** 入队只读快照，出队时再次确认用户没有继续编辑或通过私聊消费。 */
export function unreviewedCalendarChanges(userId: string) {
  const batch = pendingCalendarChanges(userId);
  if (!batch) return;
  if (!batch.changes.length) { batch.acknowledge(); return; }
  if (batch.alreadyAttempted()) return;
  return batch;
}

/** 交付层只领取批次和限定本次校准范围，不调度 Agent。 */
export function claimCalendarReview(userId: string, minutes: number, nowMs = Date.now(),
  expected?: { end: number; text: string }) {
  const batch = unreviewedCalendarChanges(userId);
  if (!batch || nowMs - batch.lastEdit < minutes * 60_000) return;
  const text = calendarUserMessage(batch.changes);
  if (expected && (batch.end !== expected.end || text !== expected.text)) return;
  const release = batch.claim(true);
  if (!release) return;
  const completed = batch.changes.filter(c => c.action === "complete");
  const item = completed[0];
  return {
    text, release, acknowledge: batch.acknowledge,
    correct(args: Record<string, unknown>) {
      if (args.action !== "correct_actual_time" || completed.length !== 1
        || item.before.length !== 16 || args.deliveryId !== item.deliveryId
        || typeof args.actualAt !== "string" || args.actualAt > item.changedAt
        || args.timeAccuracy !== "exact") return { success: false };
      const current = findUltimateDelivery(userId, item.deliveryId);
      if (current?.status !== "已完成" || current.timeAccuracy !== "inferred"
        || current.actualAt !== item.changedAt || current.completedAt !== item.changedAt) return { success: false };
      correctActualTime(userId, item.deliveryId, args.actualAt, "exact", nowLocal(new Date(nowMs)));
      return { success: true, deliveryId: item.deliveryId, actualAt: args.actualAt, timeAccuracy: "exact" };
    },
  };
}

function record(userId: string, item: ReminderDelivery, title: string, action: CalendarChange["action"],
  source: Origin, changedAt: string, reason?: string, next?: { occurrenceId: string; scheduledAt: string }) {
  appendCalendarChange(userId, { source, action, ownerId: item.ownerId, ownerType: item.ownerType,
    deliveryId: item.id, before: item.scheduledAt, title, changedAt, reason,
    actualAt: item.actualAt, timeAccuracy: item.timeAccuracy,
    ...(next ? { after: next.scheduledAt, nextId: buildDeliveryId(next.occurrenceId) } : {}) });
}

export function changeDeliveryCompletion(userId: string, id: string, completed: boolean,
  origin: Origin, submittedOnly = false, reason?: string, actual?: { actualAt: string; timeAccuracy: "inferred" | "exact" }) {
  const current = findUltimateDelivery(userId, id);
  const host = current && (current.ownerType === "event" ? readEvents(userId) : readTasks(userId))
    .find(item => item.id === current.ownerId);
  if (host?.status === "cancelled" || (host?.status === "completed" && host.timeRules.some(rule => rule.rrule))
    || (origin === "agent" && !host)) throw new DeliveryStoreError("invalid_transition");
  if (host && current && !expandOccurrenceRules({
    ownerType: current.ownerType, ownerId: host.id, timeRules: host.timeRules,
    rangeStart: current.scheduledAt, rangeEnd: current.scheduledAt,
  }).occurrences.some(entry => entry.occurrenceId === current.occurrenceId)) {
    throw new DeliveryStoreError("invalid_transition");
  }
  const now = nowLocal();
  if (submittedOnly && current?.status === "未提交") throw new DeliveryStoreError("invalid_transition");
  // 前端勾选只定位本次定时日程或任务，保留原计划作为实例键。聊天由工具传入实际时间。
  const inferred = completed && origin === "frontend" && current
    && current.scheduledAt.length === 16 ? { actualAt: now, timeAccuracy: "inferred" as const } : undefined;
  const item = setUltimateDeliveryCompletion(userId, id, completed, now, actual ?? inferred);
  if (item.deliveryType === "终极提醒" && host) {
    const sync = item.ownerType === "event"
      ? (completed ? completeNonRecurringEventIfReady : reopenNonRecurringEvent)
      : (completed ? completeNonRecurringTaskIfReady : reopenNonRecurringTask);
    sync(userId, item.ownerId);
    record(userId, item, host.title, completed ? "complete" : "reopen", origin, now, reason);
  }
  return item;
}

/** 按交付定位真实宿主，写入后沿用扫描器的实例展开和终态处理。 */
export function changeDeliverySchedule(userId: string, id: string, action: "postpone" | "finishSeries",
  target = "", now = nowLocal()) {
  const result = applyScheduleAction(userId, id, { action, target, now, origin: "frontend" });
  return typeof result === "string" ? result : "ok";
}

/** 明确记录周期事项本次未完成，不改变整个系列的规则。 */
export function markDeliveryIncomplete(userId: string, id: string, origin: Origin, reason?: string) {
  const delivery = findUltimateDelivery(userId, id);
  const host = delivery && (delivery.ownerType === "event" ? readEvents(userId) : readTasks(userId))
    .find(item => item.id === delivery.ownerId);
  if (!delivery || !host || host.status !== (delivery.ownerType === "event" ? "confirmed" : "pending")
    || !host.timeRules.some(rule => !!rule.rrule)) throw new DeliveryStoreError("invalid_transition");
  const now = nowLocal();
  const updated = markUltimateDeliveryIncomplete(userId, id, now);
  record(userId, updated, host.title, "mark_incomplete", origin, now, reason);
  return updated;
}

export function applyScheduleAction(userId: string, id: string, options: {
  action: "postpone" | "finishSeries" | "skip"; target?: string; now?: string; origin: Origin; reason?: string;
}): { deliveryId: string } | "stale" | "invalidTime" {
  const { action, target = "", now = nowLocal(), origin, reason } = options;
  const delivery = findUltimateDelivery(userId, id);
  if (!delivery || delivery.status === "已取消" || delivery.status === "已跳过" || delivery.status === "未完成") return "stale";
  const { ownerType, ownerId, scheduledAt } = delivery;
  const hosts = ownerType === "event" ? readEvents(userId) : readTasks(userId);
  const host = hosts.find(item => item.id === ownerId);
  if (!host || host.status === "completed" || host.status === "cancelled") return "stale";
  const update = ownerType === "event" ? updateEvent : updateTask;
  const recurring = host.timeRules.some(rule => rule.rrule);
  const expand = (timeRules: TimeRule[], at: string) => expandOccurrenceRules({
    ownerType, ownerId, timeRules, rangeStart: at, rangeEnd: at,
  }).occurrences;
  const source = expand(host.timeRules, scheduledAt).find(item => item.occurrenceId === delivery.occurrenceId);
  if (!source) return "stale";
  if (action === "finishSeries") {
    if (!recurring) return "stale";
    update(userId, ownerId, { status: "completed" }, now);
    completeUltimateDeliveriesForOwner(userId, ownerType, ownerId, now);
    record(userId, delivery, host.title, action, origin, now, reason);
    return { deliveryId: id };
  }
  if ((action !== "postpone" && action !== "skip") || delivery.status === "已完成") return "stale";
  if (action === "postpone" && (target.length !== scheduledAt.length || target <= scheduledAt || target <= now.slice(0, target.length)
    || shiftProjectMinutes(target, 0) !== target)) return "invalidTime";

  // 保留原 RRULE 的锚点、COUNT 和截止时间，仅为被移动的那次生成独立规则。
  const indexes = new Set(source.sourceRuleIndexes);
  const rules: TimeRule[] = [];
  host.timeRules.forEach((rule, index) => {
    if (!indexes.has(index)) rules.push(rule);
    else if (rule.rrule) rules.push({ ...rule, excludeTimes: [...(rule.excludeTimes ?? []), scheduledAt] });
  });
  if (action === "skip") {
    if (!recurring) return "stale";
    update(userId, ownerId, { timeRules: rules }, now);
    try {
      updateDeliveryStatus(userId, id, "已跳过", now);
    } catch (error) {
      update(userId, ownerId, { timeRules: host.timeRules }, host.updatedAt);
      throw error;
    }
    record(userId, delivery, host.title, action, origin, now, reason);
    return { deliveryId: id };
  }
  const original = host.timeRules[source.sourceRuleIndexes[0]];
  rules.push({
    startAt: target, endAt: target,
    ...(ownerType === "event" ? { durationMinutes: source.durationMinutes } : {}),
    ...(recurring || host.timeRules.length > 1 ? { movedFrom: original.movedFrom ?? scheduledAt } : {}),
  });
  const next = expand(rules, target).find(item => item.sourceRuleIndexes.includes(rules.length - 1));
  if (!next) return "invalidTime";
  update(userId, ownerId, { timeRules: rules }, now);
  try {
    replaceUltimateDelivery(userId, id, next.occurrenceId, target, now);
  } catch (error) {
    update(userId, ownerId, { timeRules: host.timeRules }, host.updatedAt);
    throw error;
  }
  record(userId, delivery, host.title, action, origin, now, reason, next);
  return { deliveryId: buildDeliveryId(next.occurrenceId) };
}
