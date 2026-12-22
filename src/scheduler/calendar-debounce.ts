/** 日历用户消息防抖。按用户维护一次性定时器，空闲时不访问日志。 */
import { createTrigger } from "../router/trigger/output";
import { calendarTrigger, calendarDelivery, registerCalendarPrivateMerge } from "./trigger/output";
import { config } from "../config/output";
import { calendarUserMessage, onCalendarChange, readDeliverySettings, unreviewedCalendarChanges } from "../tools/schedule_tools/output";
import { logger } from "../utils/output";
import { buildSystemMessage } from "./internal-message";
import type { ProactiveEnqueue } from "./proactive";

export function startCalendarDebounce(enqueue: ProactiveEnqueue): () => void {
  const unregisterPrivateMerge = registerCalendarPrivateMerge();
  // 身份配置变更时入口会重建订阅。
  const users = new Set(config.qq.users.map(user => user.id));
  // 日历日志是批次的权威来源，定时器只保存唤醒信号。
  function subscribe() {
    const options = calendarTrigger(readDeliverySettings().calendarDebounceMinutes * 60_000);
    return createTrigger<void>(options, (userId, _events, run) => {
      try {
        const batch = unreviewedCalendarChanges(userId);
        if (!batch) return;
        if (batch.lastEdit + run.debounceMs > Date.now()) {
          trigger.emit(userId, undefined, batch.lastEdit);
          return;
        }
        const message = buildSystemMessage(userId, calendarUserMessage(batch.changes));
        const queued = { ...message, trigger: calendarDelivery(userId, batch.end, message.raw_message), run };
        enqueue(queued);
      } catch (error) {
        logger.error("日历消息调度失败", { userId, error: String(error) });
      }
    });
  }
  let trigger = subscribe();
  function refresh(userId: string, editedAt?: number) {
    if (!users.has(userId)) return;
    try {
      trigger.cancel(userId);
      const lastEdit = editedAt ?? unreviewedCalendarChanges(userId)?.lastEdit;
      if (lastEdit !== undefined) trigger.emit(userId, undefined, lastEdit);
    } catch (error) {
      logger.error("日历消息调度失败", { userId, error: String(error) });
    }
  }
  function reload() {
    trigger.stop();
    trigger = subscribe();
    for (const userId of users) refresh(userId);
  }

  const unsubscribe = onCalendarChange((userId, editedAt) => {
    if (userId === undefined) reload();
    else refresh(userId, editedAt);
  });
  for (const userId of users) refresh(userId);
  return () => {
    unregisterPrivateMerge();
    unsubscribe();
    trigger.stop();
  };
}
