// 日历操作的触发配置及领取、校准适配。
import { triggerConfig, registerBeforePrivateChat, type TriggerDelivery } from "../../router/trigger/output";
import { claimCalendarReview, readDeliverySettings, pendingCalendarChanges, calendarUserMessage } from "../../tools/schedule_tools/output";
import { logger } from "../../utils/output";

export function registerCalendarPrivateMerge() {
  return registerBeforePrivateChat(userId => privateCalendarMessage(userId, { messageType: "private", userId }));
}

export function privateCalendarMessage(userId: string, message?: { messageType?: string; userId: string }) {
  if (message?.messageType !== "private" || message.userId !== userId) return;
    try {
      const batch = pendingCalendarChanges(userId);
      if (!batch) return;
      return { text: batch.changes.length ? calendarUserMessage(batch.changes) : "",
        claim: batch.claim, acknowledge: batch.acknowledge };
    } catch (error) {
      logger.error("读取日历变更失败", { userId, error: String(error) });
      return;
    }
}

export function calendarTrigger(debounceMs: number) {
  return triggerConfig({ tools: "all", forceSilent: true, multiTurn: false, debounceMs });
}

export function calendarDelivery(userId: string, end: number, text: string): TriggerDelivery {
  return {
    key: `calendar:${userId}`, revision: end, archive: false, interruptible: false, progress: false,
    prepare() {
      const review = claimCalendarReview(userId, readDeliverySettings().calendarDebounceMinutes,
        Date.now(), { end, text });
      if (!review) return;
      return {
        acknowledge: review.acknowledge,
        release: review.release,
      };
    },
  };
}
