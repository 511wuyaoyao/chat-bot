/**
 * create_task Agent 工具定义。
 * 创建 Task 后通过未注册的内部工具幂等创建对应 Reminder。
 */

import { CREATE_TASK_DEFINITION, CREATE_TASK_GUIDE } from "../../../prompt/tools/schedule/task";

import type { ToolHandler } from "../../../agent/tool-registry";
import { TASK_MESSAGES } from "../../../messages";
import { logger } from "../../../utils/logger";
import { syncUltimateDeliveriesBestEffort } from "../delivery/output";
import { createReminderTool } from "../reminder/output";
import { createTask, deleteTask, TaskStoreError } from "./task-store";

export const createTaskTool: ToolHandler = {
  usageGuide: CREATE_TASK_GUIDE,
  definition: CREATE_TASK_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      const task = createTask(userId, args);
      const reminderResult = createReminderTool.execute(
        { ownerType: "task", ownerId: task.id },
        userId
      );
      if (!reminderResult.success) {
        try {
          deleteTask(userId, task.id);
        } catch (rollbackError) {
          logger.error("Reminder 创建失败后回滚 Task 失败", {
            userId,
            taskId: task.id,
            error: String(rollbackError),
          });
        }
        return { success: false, error: TASK_MESSAGES.reminderCreateFailed };
      }
      syncUltimateDeliveriesBestEffort(userId, {
        ownerType: "task",
        ownerId: task.id,
        timeRules: task.timeRules,
      });
      return { success: true, task };
    } catch (error) {
      if (!(error instanceof TaskStoreError)) throw error;
      return { success: false, error: taskErrorMessage(error) };
    }
  },
};

function taskErrorMessage(error: TaskStoreError): string {
  const ruleNumber = (error.ruleIndex ?? 0) + 1;
  switch (error.code) {
    case "invalid_title": return TASK_MESSAGES.invalidTitle;
    case "time_rules_required": return TASK_MESSAGES.timeRulesRequired;
    case "invalid_start_at": return TASK_MESSAGES.invalidTime(ruleNumber, "startAt");
    case "invalid_end_at": return TASK_MESSAGES.invalidTime(ruleNumber, "endAt");
    case "inconsistent_time_format": return TASK_MESSAGES.inconsistentTimeFormat(ruleNumber);
    case "invalid_time_order": return TASK_MESSAGES.invalidTimeOrder(ruleNumber);
    case "invalid_rrule": return TASK_MESSAGES.invalidRrule(ruleNumber);
    case "invalid_exclude_date": return TASK_MESSAGES.invalidExcludeDate(ruleNumber, error.value ?? "");
    case "duplicate_exclude_date": return TASK_MESSAGES.duplicateExcludeDate(ruleNumber, error.value ?? "");
    case "invalid_urgency": return TASK_MESSAGES.invalidUrgency;
    case "invalid_proactive_chat": return TASK_MESSAGES.invalidProactiveChat;
    case "invalid_user_id": return TASK_MESSAGES.invalidUser;
    case "read_failed": return TASK_MESSAGES.readFailed;
    default: return TASK_MESSAGES.writeFailed;
  }
}
