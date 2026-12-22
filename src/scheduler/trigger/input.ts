// 调度触发适配允许依赖的外部入口。
import type { TriggerDelivery, AgentTriggerConfig, triggerConfig, registerBeforePrivateChat } from "../../router/trigger/output";
import type { claimCalendarReview, readDeliverySettings, pendingCalendarChanges, calendarUserMessage,
  savePendingChats, isProactiveFireFresh, DEFAULT_PROACTIVE_MAX_LATE_MS, PendingChat } from "../../tools/schedule_tools/output";
import type { logger, nowLocal } from "../../utils/output";
import type { InternalMessage } from "../../platform/output";
import type { QueuedMessage } from "../../router/output";
