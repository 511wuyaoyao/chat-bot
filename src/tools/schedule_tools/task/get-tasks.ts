/**
 * get_tasks Agent 工具定义。
 * 默认返回当前用户待处理的 Task，可按业务状态和实例发生日期筛选。
 */

import { GET_TASKS_DEFINITION } from "../../../prompt/tools/schedule/task";

import type { ToolHandler } from "../../../agent/tool-registry";
import { SCHEDULE_QUERY_MESSAGES, TASK_MESSAGES } from "../../../messages";
import { matchesDateRange, parseDateRange } from "../query";
import { readTasks, TaskStoreError } from "./task-store";

export const getTasksTool: ToolHandler = {
  definition: GET_TASKS_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const status = args.status ?? "pending";
    if (!["pending", "completed", "cancelled", "all"].includes(status as string)) {
      return { success: false, error: SCHEDULE_QUERY_MESSAGES.invalidStatus };
    }
    const range = parseDateRange(args);
    if (range === "invalid") return { success: false, error: SCHEDULE_QUERY_MESSAGES.invalidRange };
    try {
      return {
        success: true,
        tasks: readTasks(userId).filter((task) =>
          (status === "all" || task.status === status) && (!range || matchesDateRange(task.timeRules, range))
        ),
      };
    } catch (error) {
      if (!(error instanceof TaskStoreError)) throw error;
      switch (error.code) {
        case "invalid_user_id":
          return { success: false, error: TASK_MESSAGES.getInvalidUser };
        default:
          return { success: false, error: TASK_MESSAGES.getReadFailed };
      }
    }
  },
};
