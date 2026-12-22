/**
 * update_reminder Agent 工具：局部修改通用 Reminder，模型列表整体替换。
 */

import { UPDATE_REMINDER_DEFINITION } from "../../../prompt/tools/schedule/reminder";

import type { ToolHandler } from "../../../agent/tool-registry";
import { REMINDER_MESSAGES as M } from "../../../messages";
import { updateConfiguredReminder } from "./reminder-store";
import { reminderToolError } from "./tool-errors";

export const updateReminderTool: ToolHandler = {
  definition: UPDATE_REMINDER_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try { return { success: true, reminder: updateConfiguredReminder(userId, args.reminderId, args).toJSON() }; }
    catch (error) { return { success: false, error: reminderToolError(error) }; }
  },
};
