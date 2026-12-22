/**
 * delete_task Agent 工具定义。
 * 工具处理器由 schedule_tools/register-task-tools.ts 统一注册。
 */

import { DELETE_TASK_DEFINITION, DELETE_TASK_GUIDE } from "../../../prompt/tools/schedule/task";

import type { ToolHandler } from "../../../agent/tool-registry";
import { TASK_MESSAGES } from "../../../messages";
import { cancelPendingDeliveriesBestEffort } from "../delivery/output";
import { deleteTask, TaskStoreError } from "./task-store";

export const deleteTaskTool: ToolHandler = {
  usageGuide: DELETE_TASK_GUIDE,
  definition: DELETE_TASK_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      const task = deleteTask(userId, args.taskId as string);
      cancelPendingDeliveriesBestEffort(userId, "task", task.id);
      return { success: true, taskId: task.id };
    } catch (error) {
      if (!(error instanceof TaskStoreError)) throw error;
      return { success: false, error: deleteTaskErrorMessage(error) };
    }
  },
};

function deleteTaskErrorMessage(error: TaskStoreError): string {
  switch (error.code) {
    case "invalid_task_id":
      return TASK_MESSAGES.deleteInvalidId;
    case "task_not_found":
      return TASK_MESSAGES.deleteNotFound(error.value ?? "");
    case "invalid_user_id":
      return TASK_MESSAGES.deleteInvalidUser;
    case "read_failed":
      return TASK_MESSAGES.deleteReadFailed;
    default:
      return TASK_MESSAGES.deleteWriteFailed;
  }
}
