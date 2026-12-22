/**
 * Reminder JSON 存储与内部创建工具。
 * 只供 Event/Task 创建流程调用，不注册到 Agent toolRegistry。
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../../../utils/logger";
import { nowLocal } from "../../../utils/time-utils";
import type { ScheduleOwnerType } from "../types";
import { readEvents } from "../event/output";
import { readTasks } from "../task/output";
import { Reminder } from "./reminder";
import type { ConfiguredReminder, ReminderData, ReminderModelConfig, ReminderStore } from "./types";

export type ReminderStoreErrorCode =
  | "invalid_user_id"
  | "invalid_owner_type"
  | "invalid_owner_id"
  | "owner_not_found"
  | "invalid_reminder_id"
  | "reminder_not_found"
  | "reminder_already_configured"
  | "invalid_focus"
  | "invalid_enabled"
  | "invalid_models"
  | "no_changes"
  | "read_failed"
  | "write_failed";

export class ReminderStoreError extends Error {
  constructor(readonly code: ReminderStoreErrorCode) {
    super(code);
    this.name = "ReminderStoreError";
  }
}

export interface CreateReminderToolInput {
  ownerType: ScheduleOwnerType;
  ownerId: string;
}

export type CreateReminderToolResult =
  | { success: true }
  | { success: false };

const OWNER_TYPES = new Set<ScheduleOwnerType>(["event", "task"]);
let storageRoot = path.resolve(process.cwd(), "data");

/** 为宿主幂等创建默认 Reminder。 */
export function createReminder(
  userId: string,
  rawInput: unknown,
  createdAt = nowLocal()
): ReminderData {
  const input = normalizeInput(rawInput);
  const store = loadStore(userId);
  const existing = store.reminders.find(
    (reminder) => reminder.ownerType === input.ownerType && reminder.ownerId === input.ownerId
  );
  if (existing) return existing;

  let id = `rmd_${randomUUID()}`;
  while (store.reminders.some((reminder) => reminder.id === id)) id = `rmd_${randomUUID()}`;
  const reminder: ReminderData = {
    id,
    ownerType: input.ownerType,
    ownerId: input.ownerId,
    reminderType: "default",
    createdAt,
    updatedAt: createdAt,
  };
  store.reminders.push(reminder);
  saveStore(userId, store);
  return reminder;
}

export function readReminders(userId: string): ReminderData[] {
  return loadStore(userId).reminders;
}

/** 一次查询选中后批量更新排序状态；不修改 Delivery 或模型配置版本。 */
export function recordRankedReminders(userId: string, selections: Array<{ reminderId: string; occurrenceId: string }>, at = nowLocal()): void {
  if (selections.length === 0) return;
  const store = loadStore(userId);
  for (const selection of selections) {
    const reminder = store.reminders.find((item) => item.id === selection.reminderId);
    if (!reminder || reminder.reminderType !== "configured") throw new ReminderStoreError("reminder_not_found");
    const previous = reminder.rankingState;
    reminder.rankingState = {
      occurrenceId: selection.occurrenceId,
      shownAt: at,
      shownCount: previous?.occurrenceId === selection.occurrenceId ? previous.shownCount + 1 : 1,
    };
    reminder.updatedAt = at;
  }
  saveStore(userId, store);
}

/** 为已有宿主创建语义 Reminder；自动创建的 default 记录原位升级并保留 ID。 */
export function createConfiguredReminder(userId: string, rawInput: unknown, at = nowLocal()): Reminder {
  const input = normalizeInput(rawInput);
  const fields = isRecord(rawInput) ? rawInput : {};
  if (!ownerExists(userId, input.ownerType, input.ownerId)) throw new ReminderStoreError("owner_not_found");
  const focus = normalizeFocus(fields.focus);
  const models = normalizeModels(fields.models);
  const enabled = normalizeEnabled(fields.enabled, true);
  const store = loadStore(userId);
  const index = store.reminders.findIndex((item) => item.ownerType === input.ownerType && item.ownerId === input.ownerId);
  const existing = index >= 0 ? store.reminders[index] : undefined;
  if (existing?.reminderType === "configured") throw new ReminderStoreError("reminder_already_configured");
  const data: ConfiguredReminder = {
    id: existing?.id ?? `rmd_${randomUUID()}`,
    ownerType: input.ownerType,
    ownerId: input.ownerId,
    reminderType: "configured",
    focus,
    enabled,
    revision: 1,
    models,
    createdAt: existing?.createdAt ?? at,
    updatedAt: at,
  };
  const reminder = buildReminder(data);
  if (index >= 0) store.reminders[index] = reminder.toJSON();
  else store.reminders.push(reminder.toJSON());
  saveStore(userId, store);
  return reminder;
}

/** 只修改显式提供的配置；models 提供后整体替换。 */
export function updateConfiguredReminder(userId: string, rawId: unknown, rawChanges: unknown, at = nowLocal()): Reminder {
  const id = typeof rawId === "string" ? rawId.trim() : "";
  if (!id) throw new ReminderStoreError("invalid_reminder_id");
  const changes = isRecord(rawChanges) ? rawChanges : {};
  if (!["focus", "enabled", "models"].some((key) => Object.prototype.hasOwnProperty.call(changes, key))) {
    throw new ReminderStoreError("no_changes");
  }
  const store = loadStore(userId);
  const index = store.reminders.findIndex((item) => item.id === id && item.reminderType === "configured");
  if (index < 0) throw new ReminderStoreError("reminder_not_found");
  const previous = store.reminders[index] as ConfiguredReminder;
  const data: ConfiguredReminder = {
    ...previous,
    focus: Object.prototype.hasOwnProperty.call(changes, "focus") ? normalizeFocus(changes.focus) : previous.focus,
    enabled: Object.prototype.hasOwnProperty.call(changes, "enabled") ? normalizeEnabled(changes.enabled, true) : previous.enabled,
    models: Object.prototype.hasOwnProperty.call(changes, "models") ? normalizeModels(changes.models) : previous.models,
    revision: previous.revision + 1,
    updatedAt: at,
  };
  const reminder = buildReminder(data);
  store.reminders[index] = reminder.toJSON();
  saveStore(userId, store);
  return reminder;
}

/** 宿主物理删除后的内部级联清理；没有独立 Agent 删除工具。 */
export function deleteReminderForOwner(userId: string, ownerType: ScheduleOwnerType, ownerId: string): boolean {
  const store = loadStore(userId);
  const index = store.reminders.findIndex((item) => item.ownerType === ownerType && item.ownerId === ownerId);
  if (index < 0) return false;
  store.reminders.splice(index, 1);
  saveStore(userId, store);
  return true;
}

/** 未注册的内部工具，只暴露执行入口，不提供 Agent ToolDefinition。 */
export const createReminderTool = {
  execute(input: CreateReminderToolInput, userId: string): CreateReminderToolResult {
    try {
      createReminder(userId, input);
      return { success: true };
    } catch (error) {
      if (!(error instanceof ReminderStoreError)) throw error;
      return { success: false };
    }
  },
};

export function setReminderStorageRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
}

export function clearReminderStoreForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
}

function normalizeInput(rawInput: unknown): CreateReminderToolInput {
  const input = isRecord(rawInput) ? rawInput : {};
  if (typeof input.ownerType !== "string" || !OWNER_TYPES.has(input.ownerType as ScheduleOwnerType)) {
    throw new ReminderStoreError("invalid_owner_type");
  }
  const ownerId = typeof input.ownerId === "string" ? input.ownerId.trim() : "";
  if (!ownerId) throw new ReminderStoreError("invalid_owner_id");
  return { ownerType: input.ownerType as ScheduleOwnerType, ownerId };
}

function ownerExists(userId: string, ownerType: ScheduleOwnerType, ownerId: string): boolean {
  return ownerType === "task"
    ? readTasks(userId).some((task) => task.id === ownerId)
    : readEvents(userId).some((event) => event.id === ownerId);
}

function normalizeFocus(raw: unknown): string {
  const focus = typeof raw === "string" ? raw.trim() : "";
  if (!focus) throw new ReminderStoreError("invalid_focus");
  return focus;
}

function normalizeEnabled(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  if (typeof raw !== "boolean") throw new ReminderStoreError("invalid_enabled");
  return raw;
}

function normalizeModels(raw: unknown): ReminderModelConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new ReminderStoreError("invalid_models");
  const models: ReminderModelConfig[] = [];
  for (const item of raw) {
    if (!isRecord(item)) throw new ReminderStoreError("invalid_models");
    if (item.type === "progress_checkin") {
      models.push({ type: "progress_checkin", targetIntervalDays: item.targetIntervalDays as number,
        flexDays: item.flexDays as number, escalationFactor: item.escalationFactor as number,
        urgencyMultiplier: item.urgencyMultiplier as number });
    } else if (item.type === "deadline_delivery") {
      models.push({ type: "deadline_delivery", attentionWindowDays: item.attentionWindowDays as number,
        urgencyMultiplier: item.urgencyMultiplier as number });
    } else throw new ReminderStoreError("invalid_models");
  }
  return models;
}

function buildReminder(data: ConfiguredReminder): Reminder {
  try { return new Reminder(data); }
  catch (error) {
    if (error instanceof RangeError) throw new ReminderStoreError("invalid_models");
    throw error;
  }
}

function loadStore(userId: string): ReminderStore {
  const filePath = getReminderFilePath(userId);
  if (!fs.existsSync(filePath)) return { schemaVersion: 1, reminders: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "")) as unknown;
    if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !Array.isArray(parsed.reminders)) {
      throw new Error("invalid reminder store shape");
    }
    return parsed as unknown as ReminderStore;
  } catch (error) {
    logger.error("读取 Reminder 数据失败", { userId, filePath, error: String(error) });
    throw new ReminderStoreError("read_failed");
  }
}

function saveStore(userId: string, store: ReminderStore): void {
  const filePath = getReminderFilePath(userId);
  const directory = path.dirname(filePath);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    logger.error("保存 Reminder 数据失败", { userId, filePath, error: String(error) });
    throw new ReminderStoreError("write_failed");
  }
}

function getReminderFilePath(userId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new ReminderStoreError("invalid_user_id");
  const userRoot = path.resolve(storageRoot, userId);
  const relative = path.relative(storageRoot, userRoot);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new ReminderStoreError("invalid_user_id");
  }
  return path.join(userRoot, "schedule", "reminder", "reminders.json");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
