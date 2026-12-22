/**
 * create_event Agent 工具定义。
 * 工具处理器由 schedule_tools/register-event-tools.ts 统一注册。
 */

import { CREATE_EVENT_DEFINITION, CREATE_EVENT_GUIDE } from "../../../prompt/tools/schedule/event";

import type { ToolHandler } from "../../../agent/tool-registry";
import { EVENT_MESSAGES } from "../../../messages";
import { logger } from "../../../utils/logger";
import { syncUltimateDeliveriesBestEffort } from "../delivery/output";
import { createReminderTool } from "../reminder/output";
import { createEvent, deleteEvent, EventStoreError } from "./event-store";

export const createEventTool: ToolHandler = {
  usageGuide: CREATE_EVENT_GUIDE,
  definition: CREATE_EVENT_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      const event = createEvent(userId, args);
      const reminderResult = createReminderTool.execute(
        { ownerType: "event", ownerId: event.id },
        userId
      );
      if (!reminderResult.success) {
        try {
          deleteEvent(userId, event.id);
        } catch (rollbackError) {
          logger.error("Reminder 创建失败后回滚 Event 失败", {
            userId,
            eventId: event.id,
            error: String(rollbackError),
          });
        }
        return { success: false, error: EVENT_MESSAGES.reminderCreateFailed };
      }
      syncUltimateDeliveriesBestEffort(userId, {
        ownerType: "event",
        ownerId: event.id,
        timeRules: event.timeRules,
      });
      return { success: true, event };
    } catch (error) {
      if (!(error instanceof EventStoreError)) throw error;
      return {
        success: false,
        error: eventErrorMessage(error),
      };
    }
  },
};

function eventErrorMessage(error: EventStoreError): string {
  const ruleNumber = (error.ruleIndex ?? 0) + 1;
  switch (error.code) {
    case "invalid_title":
      return EVENT_MESSAGES.invalidTitle;
    case "time_rules_required":
      return EVENT_MESSAGES.timeRulesRequired;
    case "invalid_start_at":
      return EVENT_MESSAGES.invalidTime(ruleNumber, "startAt");
    case "invalid_end_at":
      return EVENT_MESSAGES.invalidTime(ruleNumber, "endAt");
    case "inconsistent_time_format":
      return EVENT_MESSAGES.inconsistentTimeFormat(ruleNumber);
    case "invalid_time_order":
      return EVENT_MESSAGES.invalidTimeOrder(ruleNumber);
    case "invalid_duration":
      return EVENT_MESSAGES.invalidDuration(ruleNumber);
    case "invalid_rrule":
      return EVENT_MESSAGES.invalidRrule(ruleNumber);
    case "non_uniform_rrule":
      return EVENT_MESSAGES.nonUniformRrule(ruleNumber);
    case "recurring_exclude_dates":
      return EVENT_MESSAGES.recurringExcludeDates(ruleNumber);
    case "invalid_exclude_date":
      return EVENT_MESSAGES.invalidExcludeDate(ruleNumber, error.value ?? "");
    case "duplicate_exclude_date":
      return EVENT_MESSAGES.duplicateExcludeDate(ruleNumber, error.value ?? "");
    case "invalid_urgency":
      return EVENT_MESSAGES.invalidUrgency;
    case "invalid_proactive_chat":
      return EVENT_MESSAGES.invalidProactiveChat;
    case "invalid_user_id":
      return EVENT_MESSAGES.invalidUser;
    case "read_failed":
      return EVENT_MESSAGES.readFailed;
    case "write_failed":
      return EVENT_MESSAGES.writeFailed;
    default:
      return EVENT_MESSAGES.writeFailed;
  }
}
