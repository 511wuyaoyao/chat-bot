/**
 * delete_marker Agent 工具定义。
 * 工具处理器由 schedule_tools/register-marker-tools.ts 统一注册。
 */

import { DELETE_MARKER_DEFINITION, DELETE_MARKER_GUIDE } from "../../../prompt/tools/schedule/marker";

import type { ToolHandler } from "../../../agent/tool-registry";
import { MARKER_MESSAGES } from "../../../messages";
import { deleteMarker, isProtectedMarker, MarkerStoreError } from "./marker-store";

export const deleteMarkerTool: ToolHandler = {
  usageGuide: DELETE_MARKER_GUIDE,
  definition: DELETE_MARKER_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      if (isProtectedMarker(userId, args.markerId)) return { success: false, error: MARKER_MESSAGES.transactionReadOnly };
      const marker = deleteMarker(userId, args.markerId as string);
      return { success: true, markerId: marker.id };
    } catch (error) {
      if (!(error instanceof MarkerStoreError)) throw error;
      return { success: false, error: deleteMarkerErrorMessage(error) };
    }
  },
};

function deleteMarkerErrorMessage(error: MarkerStoreError): string {
  switch (error.code) {
    case "invalid_marker_id":
      return MARKER_MESSAGES.deleteInvalidId;
    case "marker_not_found":
      return MARKER_MESSAGES.deleteNotFound(error.value ?? "");
    case "invalid_user_id":
      return MARKER_MESSAGES.deleteInvalidUser;
    case "read_failed":
      return MARKER_MESSAGES.deleteReadFailed;
    default:
      return MARKER_MESSAGES.deleteWriteFailed;
  }
}
