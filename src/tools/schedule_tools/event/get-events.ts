/**
 * get_events Agent 工具定义。
 * 默认返回当前用户未完成的 Event，可按业务状态和实例发生日期筛选。
 */

import { GET_EVENTS_DEFINITION } from "../../../prompt/tools/schedule/event";

import type { ToolHandler } from "../../../agent/tool-registry";
import { EVENT_MESSAGES, SCHEDULE_QUERY_MESSAGES } from "../../../messages";
import { matchesDateRange, parseDateRange } from "../query";
import { EventStoreError, readEvents } from "./event-store";

export const getEventsTool: ToolHandler = {
  definition: GET_EVENTS_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const status = args.status ?? "confirmed";
    if (!["confirmed", "completed", "cancelled", "all"].includes(status as string)) {
      return { success: false, error: SCHEDULE_QUERY_MESSAGES.invalidStatus };
    }
    const range = parseDateRange(args);
    if (range === "invalid") return { success: false, error: SCHEDULE_QUERY_MESSAGES.invalidRange };
    try {
      return {
        success: true,
        events: readEvents(userId).filter((event) =>
          (status === "all" || event.status === status) && (!range || matchesDateRange(event.timeRules, range))
        ),
      };
    } catch (error) {
      if (!(error instanceof EventStoreError)) throw error;
      switch (error.code) {
        case "invalid_user_id":
          return { success: false, error: EVENT_MESSAGES.getInvalidUser };
        case "read_failed":
          return { success: false, error: EVENT_MESSAGES.getReadFailed };
        default:
          return { success: false, error: EVENT_MESSAGES.getReadFailed };
      }
    }
  },
};
