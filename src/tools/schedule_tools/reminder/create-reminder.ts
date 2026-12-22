/**
 * create_reminder Agent 工具：为已有 Task/Event 配置可组合的语义模型。
 */

import { CREATE_REMINDER_DEFINITION } from "../../../prompt/tools/schedule/reminder";

import type { ToolHandler } from "../../../agent/tool-registry";
import { REMINDER_MESSAGES as M } from "../../../messages";
import { createConfiguredReminder } from "./reminder-store";
import { reminderToolError } from "./tool-errors";

export const createReminderAgentTool: ToolHandler = {
  definition: CREATE_REMINDER_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try { return { success: true, reminder: createConfiguredReminder(userId, args).toJSON() }; }
    catch (error) { return { success: false, error: reminderToolError(error) }; }
  },
};
