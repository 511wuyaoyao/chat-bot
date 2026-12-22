/**
 * Reminder Agent 工具的统一错误文案映射。
 */

import { REMINDER_MESSAGES } from "../../../messages";
import { ReminderStoreError } from "./reminder-store";

export function reminderToolError(error: unknown): string {
  if (!(error instanceof ReminderStoreError)) return REMINDER_MESSAGES.readFailed;
  switch (error.code) {
    case "owner_not_found":
    case "reminder_not_found": return REMINDER_MESSAGES.notFound;
    case "reminder_already_configured": return REMINDER_MESSAGES.alreadyConfigured;
    case "no_changes": return REMINDER_MESSAGES.noChanges;
    case "read_failed": return REMINDER_MESSAGES.readFailed;
    case "write_failed": return REMINDER_MESSAGES.writeFailed;
    default: return REMINDER_MESSAGES.invalid;
  }
}
