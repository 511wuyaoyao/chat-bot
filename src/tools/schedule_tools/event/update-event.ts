/**
 * update_event Agent 工具定义。
 * 工具处理器由 schedule_tools/register-event-tools.ts 统一注册。
 */

import { UPDATE_EVENT_DEFINITION, UPDATE_EVENT_GUIDE } from "../../../prompt/tools/schedule/event";

import type { ToolHandler } from "../../../agent/tool-registry";
import { EVENT_MESSAGES } from "../../../messages";
import { cancelPendingDeliveriesBestEffort, completeUltimateDeliveriesBestEffort, syncUltimateDeliveriesBestEffort } from "../delivery/output";
import { EventStoreError, updateEvent } from "./event-store";

export const updateEventTool: ToolHandler = {
  usageGuide: UPDATE_EVENT_GUIDE,
  definition: UPDATE_EVENT_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      const event = updateEvent(userId, args.eventId as string, args);
      if (event.status === "completed") {
        completeUltimateDeliveriesBestEffort(userId, "event", event.id, event.updatedAt);
      } else if (event.status === "cancelled") {
        cancelPendingDeliveriesBestEffort(userId, "event", event.id);
      } else {
        syncUltimateDeliveriesBestEffort(
          userId,
          { ownerType: "event", ownerId: event.id, timeRules: event.timeRules },
          { cancelStale: true }
        );
      }
      return { success: true, event };
    } catch (error) {
      if (!(error instanceof EventStoreError)) throw error;
      return { success: false, error: updateEventErrorMessage(error) };
    }
  },
};

function updateEventErrorMessage(error: EventStoreError): string {
  const ruleNumber = (error.ruleIndex ?? 0) + 1;
  switch (error.code) {
    case "invalid_event_id":
      return EVENT_MESSAGES.updateInvalidId;
    case "event_not_found":
      return EVENT_MESSAGES.updateNotFound(error.value ?? "");
    case "no_changes":
      return EVENT_MESSAGES.updateNoChanges;
    case "invalid_title":
      return EVENT_MESSAGES.updateInvalidTitle;
    case "time_rules_required":
      return EVENT_MESSAGES.updateTimeRulesRequired;
    case "invalid_start_at":
      return EVENT_MESSAGES.updateInvalidTime(ruleNumber, "startAt");
    case "invalid_end_at":
      return EVENT_MESSAGES.updateInvalidTime(ruleNumber, "endAt");
    case "inconsistent_time_format":
      return EVENT_MESSAGES.updateInconsistentTimeFormat(ruleNumber);
    case "invalid_time_order":
      return EVENT_MESSAGES.updateInvalidTimeOrder(ruleNumber);
    case "invalid_duration":
      return EVENT_MESSAGES.updateInvalidDuration(ruleNumber);
    case "invalid_rrule":
      return EVENT_MESSAGES.updateInvalidRrule(ruleNumber);
    case "non_uniform_rrule":
      return EVENT_MESSAGES.updateNonUniformRrule(ruleNumber);
    case "recurring_exclude_dates":
      return EVENT_MESSAGES.updateRecurringExcludeDates(ruleNumber);
    case "invalid_exclude_date":
      return EVENT_MESSAGES.updateInvalidExcludeDate(ruleNumber, error.value ?? "");
    case "duplicate_exclude_date":
      return EVENT_MESSAGES.updateDuplicateExcludeDate(ruleNumber, error.value ?? "");
    case "invalid_urgency":
      return EVENT_MESSAGES.updateInvalidUrgency;
    case "invalid_status":
      return EVENT_MESSAGES.updateInvalidStatus;
    case "invalid_proactive_chat":
      return EVENT_MESSAGES.updateInvalidProactiveChat;
    case "invalid_optional_field":
      return EVENT_MESSAGES.updateInvalidOptionalField(error.value ?? "字段");
    case "invalid_user_id":
      return EVENT_MESSAGES.updateInvalidUser;
    case "read_failed":
      return EVENT_MESSAGES.updateReadFailed;
    case "write_failed":
      return EVENT_MESSAGES.updateWriteFailed;
  }
}
