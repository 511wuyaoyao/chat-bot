/**
 * get_reminders Agent 工具：按宿主或提醒 ID 读取当前用户的语义配置，隐藏内部默认关联。
 */

import { GET_REMINDERS_DEFINITION } from "../../../prompt/tools/schedule/reminder";

import type { ToolHandler } from "../../../agent/tool-registry";
import { REMINDER_MESSAGES as M } from "../../../messages";
import { readEvents } from "../event/output";
import { readTasks } from "../task/output";
import { readReminders } from "./reminder-store";
import { reminderToolError } from "./tool-errors";

export const getRemindersTool: ToolHandler = {
  definition: GET_REMINDERS_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    try {
      if (args.ownerType !== undefined && args.ownerType !== "task" && args.ownerType !== "event") {
        return { success: false, error: M.invalid };
      }
      for (const key of ["ownerId", "ownerTitle", "reminderId"]) {
        if (args[key] !== undefined && (typeof args[key] !== "string" || !(args[key] as string).trim())) {
          return { success: false, error: M.invalid };
        }
      }
      const ownerTitle = typeof args.ownerTitle === "string" ? args.ownerTitle.trim() : undefined;
      const matchingOwnerIds = ownerTitle === undefined ? undefined : new Set([
        ...(args.ownerType === "event" ? [] : readTasks(userId)),
        ...(args.ownerType === "task" ? [] : readEvents(userId)),
      ].filter((owner) => owner.title === ownerTitle).map((owner) => owner.id));
      const reminders = readReminders(userId).filter((item) =>
        item.reminderType === "configured" &&
        (args.ownerType === undefined || item.ownerType === args.ownerType) &&
        (args.ownerId === undefined || item.ownerId === (args.ownerId as string).trim()) &&
        (matchingOwnerIds === undefined || matchingOwnerIds.has(item.ownerId)) &&
        (args.reminderId === undefined || item.id === (args.reminderId as string).trim()));
      return { success: true, reminders };
    } catch (error) { return { success: false, error: reminderToolError(error) }; }
  },
};
