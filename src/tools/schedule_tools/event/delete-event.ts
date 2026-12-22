/**
 * delete_event Agent 工具定义。
 * 工具处理器由 schedule_tools/register-event-tools.ts 统一注册。
 */

import { DELETE_EVENT_DEFINITION, DELETE_EVENT_GUIDE } from "../../../prompt/tools/schedule/event";

import type { ToolHandler } from "../../../agent/tool-registry";
import { EVENT_MESSAGES } from "../../../messages";
import { cancelPendingDeliveriesBestEffort } from "../delivery/output";
import { deleteEvent, EventStoreError } from "./event-store";

export const deleteEventTool: ToolHandler = {
  usageGuide: DELETE_EVENT_GUIDE,
  definition: DELETE_EVENT_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      const event = deleteEvent(userId, args.eventId as string);
      cancelPendingDeliveriesBestEffort(userId, "event", event.id);
      return { success: true, eventId: event.id };
    } catch (error) {
      if (!(error instanceof EventStoreError)) throw error;
      return { success: false, error: deleteEventErrorMessage(error) };
    }
  },
};

function deleteEventErrorMessage(error: EventStoreError): string {
  switch (error.code) {
    case "invalid_event_id":
      return EVENT_MESSAGES.deleteInvalidId;
    case "event_not_found":
      return EVENT_MESSAGES.deleteNotFound(error.value ?? "");
    case "invalid_user_id":
      return EVENT_MESSAGES.deleteInvalidUser;
    case "read_failed":
      return EVENT_MESSAGES.deleteReadFailed;
    case "write_failed":
      return EVENT_MESSAGES.deleteWriteFailed;
    default:
      return EVENT_MESSAGES.deleteWriteFailed;
  }
}
