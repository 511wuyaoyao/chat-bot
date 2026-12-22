/**
 * update_marker Agent 工具定义。
 * 工具处理器由 schedule_tools/register-marker-tools.ts 统一注册。
 */

import { UPDATE_MARKER_DEFINITION, UPDATE_MARKER_GUIDE } from "../../../prompt/tools/schedule/marker";

import type { ToolHandler } from "../../../agent/tool-registry";
import { MARKER_MESSAGES } from "../../../messages";
import { isProtectedMarker, MarkerStoreError, updateMarker } from "./marker-store";

export const updateMarkerTool: ToolHandler = {
  usageGuide: UPDATE_MARKER_GUIDE,
  definition: UPDATE_MARKER_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      if (isProtectedMarker(userId, args.markerId) || (args.type !== undefined && args.type !== "normal")) {
        return { success: false, error: MARKER_MESSAGES.transactionReadOnly };
      }
      const marker = updateMarker(userId, args.markerId as string, args);
      return { success: true, marker };
    } catch (error) {
      if (!(error instanceof MarkerStoreError)) throw error;
      return { success: false, error: updateMarkerErrorMessage(error) };
    }
  },
};

function updateMarkerErrorMessage(error: MarkerStoreError): string {
  const ruleNumber = (error.ruleIndex ?? 0) + 1;
  switch (error.code) {
    case "invalid_marker_id":
      return MARKER_MESSAGES.updateInvalidId;
    case "marker_not_found":
      return MARKER_MESSAGES.updateNotFound(error.value ?? "");
    case "no_changes":
      return MARKER_MESSAGES.updateNoChanges;
    case "invalid_title":
      return MARKER_MESSAGES.updateInvalidTitle;
    case "time_rules_required":
      return MARKER_MESSAGES.updateTimeRulesRequired;
    case "invalid_start_at":
      return MARKER_MESSAGES.updateInvalidTime(ruleNumber, "startAt");
    case "invalid_end_at":
      return MARKER_MESSAGES.updateInvalidTime(ruleNumber, "endAt");
    case "inconsistent_time_format":
      return MARKER_MESSAGES.updateInconsistentTimeFormat(ruleNumber);
    case "invalid_time_order":
      return MARKER_MESSAGES.updateInvalidTimeOrder(ruleNumber);
    case "invalid_rrule":
      return MARKER_MESSAGES.updateInvalidRrule(ruleNumber);
    case "invalid_exclude_date":
      return MARKER_MESSAGES.updateInvalidExcludeDate(ruleNumber, error.value ?? "");
    case "duplicate_exclude_date":
      return MARKER_MESSAGES.updateDuplicateExcludeDate(ruleNumber, error.value ?? "");
    case "invalid_urgency":
      return MARKER_MESSAGES.updateInvalidUrgency;
    case "invalid_proactive_chat":
      return MARKER_MESSAGES.updateInvalidProactiveChat;
    case "invalid_optional_field":
      return MARKER_MESSAGES.updateInvalidOptionalField(error.value ?? "字段");
    case "invalid_user_id":
      return MARKER_MESSAGES.updateInvalidUser;
    case "read_failed":
      return MARKER_MESSAGES.updateReadFailed;
    default:
      return MARKER_MESSAGES.updateWriteFailed;
  }
}
