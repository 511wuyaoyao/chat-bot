/** 实例查询与操作的 Agent 适配层，共用日历的交付服务。 */
import { GET_DELIVERIES_DEFINITION, UPDATE_DELIVERY_DEFINITION } from "../../prompt/output";
import { DELIVERY_MESSAGES as M, CALENDAR_MESSAGES } from "../../messages";
import { shiftProjectMinutes } from "../../utils/output";
import { readEvents } from "./event/output";
import { readTasks } from "./task/output";
import { getUltimateDeliveries, findUltimateDelivery, correctActualTime } from "./delivery/output";
import { applyScheduleAction, changeDeliveryCompletion, markDeliveryIncomplete } from "./delivery-actions";

const invalid = { success: false, error: M.invalidAction };
const failed = { success: false, error: M.actionFailed };

export const getDeliveriesTool = {
  definition: GET_DELIVERIES_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const { date, ownerType, ownerId, ownerTitle } = args;
    if (typeof date !== "string" || date.length !== 10 || shiftProjectMinutes(date, 0) !== date
      || (ownerType !== undefined && ownerType !== "event" && ownerType !== "task")
      || [ownerId, ownerTitle].some(v => v !== undefined && (typeof v !== "string" || !v.trim()))
      || Object.keys(args).some(k => !["date", "ownerType", "ownerId", "ownerTitle"].includes(k))) return invalid;
    try {
      const tasks = new Map(readTasks(userId).map(host => [host.id, host]));
      const events = new Map(readEvents(userId).map(host => [host.id, host]));
      const items = getUltimateDeliveries(userId, date, date).flatMap(d => {
        const host = (d.ownerType === "task" ? tasks : events).get(d.ownerId);
        if (!host || d.status === "已取消" || (ownerType && d.ownerType !== ownerType)
          || (ownerId && d.ownerId !== ownerId) || (ownerTitle && host.title !== ownerTitle)) return [];
        return [{ deliveryId: d.id, ownerType: d.ownerType, ownerId: host.id, title: host.title,
          recurring: host.timeRules.some(rule => !!rule.rrule), scheduledAt: d.scheduledAt,
          completedAt: d.completedAt, incompleteAt: d.incompleteAt, actualAt: d.actualAt, timeAccuracy: d.timeAccuracy,
          status: d.status, ownerStatus: host.status }];
      });
      return { success: true, items };
    } catch { return failed; }
  },
};

export const updateDeliveryTool = {
  definition: UPDATE_DELIVERY_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const { deliveryId, action, targetAt, reason, actualAt, timeAccuracy } = args;
    if ((actualAt !== undefined && (typeof actualAt !== "string" || (action !== "complete" && action !== "correct_actual_time")))
      || (action === "correct_actual_time" && typeof actualAt !== "string")
      || (timeAccuracy !== undefined && (actualAt === undefined || (timeAccuracy !== "exact" && timeAccuracy !== "inferred")))) return invalid;
    const accuracy = timeAccuracy === "exact" ? "exact" : "inferred";
    if (typeof deliveryId !== "string" || !deliveryId.trim()
      || (reason !== undefined && (typeof reason !== "string" || reason.length > 500))
      || (action === "postpone" ? typeof targetAt !== "string" : targetAt !== undefined)
      || Object.keys(args).some(k => !["deliveryId", "action", "targetAt", "reason", "actualAt", "timeAccuracy"].includes(k))) return invalid;
    try {
      let id = deliveryId;
      if (action === "complete" || action === "reopen") {
        changeDeliveryCompletion(userId, id, action === "complete", "agent", false, reason,
          typeof actualAt === "string" ? { actualAt, timeAccuracy: accuracy } : undefined);
      } else if (action === "correct_actual_time" && typeof actualAt === "string") {
        correctActualTime(userId, id, actualAt, accuracy);
      } else if (action === "mark_incomplete") {
        markDeliveryIncomplete(userId, id, "agent", typeof reason === "string" ? reason : undefined);
      } else if (action === "postpone" || action === "skip") {
        const result = applyScheduleAction(userId, id, { action, origin: "agent", reason,
          target: typeof targetAt === "string" ? targetAt : undefined });
        if (typeof result === "string") return { success: false,
          error: result === "invalidTime" ? CALENDAR_MESSAGES.invalidPostponeTime : CALENDAR_MESSAGES.staleDelivery };
        id = result.deliveryId;
      } else return invalid;
      const item = findUltimateDelivery(userId, id);
      if (!item) return failed;
      return { success: true, deliveryId: id, scheduledAt: item.scheduledAt, status: item.status,
        incompleteAt: item.incompleteAt, actualAt: item.actualAt, timeAccuracy: item.timeAccuracy };
    } catch { return failed; }
  },
};
