/**
 * update_task Agent 工具定义。
 * 工具处理器由 schedule_tools/register-task-tools.ts 统一注册。
 */

import { UPDATE_TASK_DEFINITION, UPDATE_TASK_GUIDE } from "../../../prompt/tools/schedule/task";

import type { ToolHandler } from "../../../agent/tool-registry";
import { TASK_MESSAGES } from "../../../messages";
import { cancelPendingDeliveriesBestEffort, completeUltimateDeliveriesBestEffort, syncUltimateDeliveriesBestEffort } from "../delivery/output";
import { TaskStoreError, updateTask } from "./task-store";

export const updateTaskTool: ToolHandler = {
  usageGuide: UPDATE_TASK_GUIDE,
  definition: UPDATE_TASK_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      const task = updateTask(userId, args.taskId as string, args);
      if (task.status === "completed") {
        completeUltimateDeliveriesBestEffort(userId, "task", task.id, task.updatedAt);
      } else if (task.status === "cancelled") {
        cancelPendingDeliveriesBestEffort(userId, "task", task.id);
      } else {
        syncUltimateDeliveriesBestEffort(
          userId,
          { ownerType: "task", ownerId: task.id, timeRules: task.timeRules },
          { cancelStale: true }
        );
      }
      return { success: true, task };
    } catch (error) {
      if (!(error instanceof TaskStoreError)) throw error;
      return { success: false, error: updateTaskErrorMessage(error) };
    }
  },
};

function updateTaskErrorMessage(error: TaskStoreError): string {
  const ruleNumber = (error.ruleIndex ?? 0) + 1;
  switch (error.code) {
    case "invalid_task_id":
      return TASK_MESSAGES.updateInvalidId;
    case "task_not_found":
      return TASK_MESSAGES.updateNotFound(error.value ?? "");
    case "no_changes":
      return TASK_MESSAGES.updateNoChanges;
    case "invalid_title":
      return TASK_MESSAGES.updateInvalidTitle;
    case "time_rules_required":
      return TASK_MESSAGES.updateTimeRulesRequired;
    case "invalid_start_at":
      return TASK_MESSAGES.updateInvalidTime(ruleNumber, "startAt");
    case "invalid_end_at":
      return TASK_MESSAGES.updateInvalidTime(ruleNumber, "endAt");
    case "inconsistent_time_format":
      return TASK_MESSAGES.updateInconsistentTimeFormat(ruleNumber);
    case "invalid_time_order":
      return TASK_MESSAGES.updateInvalidTimeOrder(ruleNumber);
    case "invalid_rrule":
      return TASK_MESSAGES.updateInvalidRrule(ruleNumber);
    case "invalid_exclude_date":
      return TASK_MESSAGES.updateInvalidExcludeDate(ruleNumber, error.value ?? "");
    case "duplicate_exclude_date":
      return TASK_MESSAGES.updateDuplicateExcludeDate(ruleNumber, error.value ?? "");
    case "invalid_urgency":
      return TASK_MESSAGES.updateInvalidUrgency;
    case "invalid_status":
      return TASK_MESSAGES.updateInvalidStatus;
    case "invalid_proactive_chat":
      return TASK_MESSAGES.updateInvalidProactiveChat;
    case "invalid_optional_field":
      return TASK_MESSAGES.updateInvalidOptionalField(error.value ?? "字段");
    case "invalid_user_id":
      return TASK_MESSAGES.updateInvalidUser;
    case "read_failed":
      return TASK_MESSAGES.updateReadFailed;
    default:
      return TASK_MESSAGES.updateWriteFailed;
  }
}
