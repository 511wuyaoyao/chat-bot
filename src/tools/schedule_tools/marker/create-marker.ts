/**
 * create_marker Agent 工具定义。
 * Marker 不创建 Reminder，也不生成 Delivery，因此创建后不需要交付同步。
 */

import { CREATE_MARKER_DEFINITION, CREATE_MARKER_GUIDE } from "../../../prompt/tools/schedule/marker";

import type { ToolHandler } from "../../../agent/tool-registry";
import { MARKER_MESSAGES } from "../../../messages";
import { createMarker, isTransactionMarker, MarkerStoreError } from "./marker-store";

export const createMarkerTool: ToolHandler = {
  usageGuide: CREATE_MARKER_GUIDE,
  definition: CREATE_MARKER_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      const sourceText = typeof args.sourceText === "string" ? args.sourceText.trim() : undefined;
      if ((args.type !== undefined && args.type !== "normal") || isTransactionMarker({ sourceText })) {
        return { success: false, error: MARKER_MESSAGES.transactionReadOnly };
      }
      const marker = createMarker(userId, args);
      return { success: true, marker };
    } catch (error) {
      if (!(error instanceof MarkerStoreError)) throw error;
      return { success: false, error: markerErrorMessage(error) };
    }
  },
};

function markerErrorMessage(error: MarkerStoreError): string {
  const ruleNumber = (error.ruleIndex ?? 0) + 1;
  switch (error.code) {
    case "invalid_title":
      return MARKER_MESSAGES.invalidTitle;
    case "time_rules_required":
      return MARKER_MESSAGES.timeRulesRequired;
    case "invalid_start_at":
      return MARKER_MESSAGES.invalidTime(ruleNumber, "startAt");
    case "invalid_end_at":
      return MARKER_MESSAGES.invalidTime(ruleNumber, "endAt");
    case "inconsistent_time_format":
      return MARKER_MESSAGES.inconsistentTimeFormat(ruleNumber);
    case "invalid_time_order":
      return MARKER_MESSAGES.invalidTimeOrder(ruleNumber);
    case "invalid_rrule":
      return MARKER_MESSAGES.invalidRrule(ruleNumber);
    case "invalid_exclude_date":
      return MARKER_MESSAGES.invalidExcludeDate(ruleNumber, error.value ?? "");
    case "duplicate_exclude_date":
      return MARKER_MESSAGES.duplicateExcludeDate(ruleNumber, error.value ?? "");
    case "invalid_urgency":
      return MARKER_MESSAGES.invalidUrgency;
    case "invalid_proactive_chat":
      return MARKER_MESSAGES.invalidProactiveChat;
    case "invalid_user_id":
      return MARKER_MESSAGES.invalidUser;
    case "read_failed":
      return MARKER_MESSAGES.readFailed;
    default:
      return MARKER_MESSAGES.writeFailed;
  }
}
