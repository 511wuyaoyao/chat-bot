/**
 * Task JSON 存储与创建逻辑。
 * 负责运行时校验、ID 和时间戳生成，以及 tasks.json 的原子写入。
 */

import { randomUUID } from "node:crypto";
import { notifyDataChange } from "../../../utils/output";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../../../utils/logger";
import { nowLocal } from "../../../utils/time-utils";
import { deleteReminderForOwner } from "../reminder/output";
import type { TimeRule, Urgency } from "../types";
import type { Task, TaskStatus } from "./types";

export type TaskStoreErrorCode =
  | "invalid_title"
  | "time_rules_required"
  | "invalid_start_at"
  | "invalid_end_at"
  | "inconsistent_time_format"
  | "invalid_time_order"
  | "invalid_rrule"
  | "invalid_exclude_date"
  | "duplicate_exclude_date"
  | "invalid_urgency"
  | "invalid_status"
  | "invalid_proactive_chat"
  | "invalid_optional_field"
  | "invalid_task_id"
  | "task_not_found"
  | "no_changes"
  | "invalid_user_id"
  | "read_failed"
  | "write_failed";

export class TaskStoreError extends Error {
  constructor(
    readonly code: TaskStoreErrorCode,
    readonly ruleIndex?: number,
    readonly value?: string
  ) {
    super(code);
    this.name = "TaskStoreError";
  }
}

type ParsedProjectTime = { kind: "date" | "date-time"; timestamp: number };
type TaskCreateInput = Pick<
  Task,
  "title" | "description" | "sourceText" | "location" | "timeRules" | "urgency" | "proactiveChat"
>;

const RRULE_FREQUENCIES = new Set([
  "SECONDLY", "MINUTELY", "HOURLY", "DAILY", "WEEKLY", "MONTHLY", "YEARLY",
]);
const TASK_URGENCIES = new Set<Urgency>(["宽松", "正常", "优先", "紧急"]);
const TASK_STATUSES = new Set<TaskStatus>(["pending", "completed", "cancelled"]);
let storageRoot = path.resolve(process.cwd(), "data");

export function createTask(
  userId: string,
  rawInput: unknown,
  createdAt = nowLocal()
): Task {
  const input = normalizeCreateInput(rawInput);
  const tasks = loadStore(userId);
  let id = `tsk_${randomUUID()}`;
  while (tasks.some((task) => task.id === id)) id = `tsk_${randomUUID()}`;

  const task: Task = {
    id,
    title: input.title,
    timeRules: input.timeRules,
    urgency: input.urgency,
    status: "pending",
    createdAt,
    updatedAt: createdAt,
  };
  if (input.description !== undefined) task.description = input.description;
  if (input.sourceText !== undefined) task.sourceText = input.sourceText;
  if (input.location !== undefined) task.location = input.location;
  // 主动对话只在开启时落字段；关闭时 tasks.json 里不存在该字段
  if (input.proactiveChat === true) task.proactiveChat = true;
  tasks.push(task);
  saveStore(userId, tasks);
  return task;
}

export function readTasks(userId: string): Task[] {
  return loadStore(userId);
}

/** 按 ID 局部更新 Task；timeRules 一旦提供就整体替换，不做按项合并。 */
export function updateTask(
  userId: string,
  taskId: string,
  rawChanges: unknown,
  updatedAt = nowLocal()
): Task {
  const normalizedId = normalizeTaskId(taskId);
  const changes = normalizeUpdateInput(rawChanges);
  const tasks = loadStore(userId);
  const index = tasks.findIndex((task) => task.id === normalizedId);
  if (index < 0) throw new TaskStoreError("task_not_found", undefined, normalizedId);

  const current = tasks[index];
  const updated: Task = { ...current, updatedAt };
  if (changes.title !== undefined) updated.title = changes.title;
  if (changes.timeRules !== undefined) updated.timeRules = changes.timeRules;
  if (changes.urgency !== undefined) updated.urgency = changes.urgency;
  if (changes.status !== undefined) updated.status = changes.status;
  if (changes.proactiveChat === true) updated.proactiveChat = true;
  else if (changes.proactiveChat === null) delete updated.proactiveChat;
  applyOptionalField(updated, changes, "description");
  applyOptionalField(updated, changes, "location");

  tasks[index] = updated;
  saveStore(userId, tasks);
  return updated;
}

/** 按 ID 物理删除 Task，并返回被删除对象。 */
export function deleteTask(userId: string, taskId: string): Task {
  const normalizedId = normalizeTaskId(taskId);
  const tasks = loadStore(userId);
  const index = tasks.findIndex((task) => task.id === normalizedId);
  if (index < 0) throw new TaskStoreError("task_not_found", undefined, normalizedId);
  const [deleted] = tasks.splice(index, 1);
  saveStore(userId, tasks);
  try {
    deleteReminderForOwner(userId, "task", deleted.id);
  } catch (error) {
    logger.error("删除 Task 后清理 Reminder 失败", { userId, taskId: deleted.id, error: String(error) });
  }
  return deleted;
}

export function setTaskStorageRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
}

export function clearTaskStoreForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
}

function normalizeCreateInput(rawInput: unknown): TaskCreateInput {
  const input = isRecord(rawInput) ? rawInput : {};
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) throw new TaskStoreError("invalid_title");
  if (!Array.isArray(input.timeRules) || input.timeRules.length === 0) {
    throw new TaskStoreError("time_rules_required");
  }

  const normalized: TaskCreateInput = {
    title,
    timeRules: input.timeRules.map((rule, index) => normalizeTimeRule(rule, index)),
    urgency: normalizeUrgency(input.urgency),
  };
  const description = optionalTrimmedString(input.description);
  const sourceText = optionalTrimmedString(input.sourceText);
  const location = optionalTrimmedString(input.location);
  if (description !== undefined) normalized.description = description;
  if (sourceText !== undefined) normalized.sourceText = sourceText;
  if (location !== undefined) normalized.location = location;
  if (normalizeProactiveChat(input.proactiveChat, false) === true) normalized.proactiveChat = true;
  return normalized;
}

/**
 * 主动对话开关：缺省、false 与 null 都表示关闭（关闭时不持久化该字段）。
 * create 只接受 boolean；update 额外接受 null 作为显式清除；其他类型一律报错。
 */
function normalizeProactiveChat(raw: unknown, allowNull: boolean): boolean | null {
  if (raw === undefined) return null;
  if (allowNull && raw === null) return null;
  if (typeof raw !== "boolean") throw new TaskStoreError("invalid_proactive_chat");
  return raw ? true : null;
}

type TaskUpdateInput = Partial<
  Pick<Task, "title" | "timeRules" | "urgency" | "status">
> & {
  description?: string | null;
  location?: string | null;
  proactiveChat?: boolean | null;
};

function normalizeUpdateInput(rawChanges: unknown): TaskUpdateInput {
  const input = isRecord(rawChanges) ? rawChanges : {};
  const normalized: TaskUpdateInput = {};
  let fieldCount = 0;

  if (hasOwn(input, "title")) {
    fieldCount += 1;
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) throw new TaskStoreError("invalid_title");
    normalized.title = title;
  }
  if (hasOwn(input, "description")) {
    fieldCount += 1;
    normalized.description = normalizeOptionalUpdateField(input.description, "description");
  }
  if (hasOwn(input, "location")) {
    fieldCount += 1;
    normalized.location = normalizeOptionalUpdateField(input.location, "location");
  }
  if (hasOwn(input, "timeRules")) {
    fieldCount += 1;
    if (!Array.isArray(input.timeRules) || input.timeRules.length === 0) {
      throw new TaskStoreError("time_rules_required");
    }
    normalized.timeRules = input.timeRules.map((rule, index) => normalizeTimeRule(rule, index));
  }
  if (hasOwn(input, "urgency")) {
    fieldCount += 1;
    normalized.urgency = normalizeUrgency(input.urgency);
  }
  if (hasOwn(input, "status")) {
    fieldCount += 1;
    if (typeof input.status !== "string" || !TASK_STATUSES.has(input.status as TaskStatus)) {
      throw new TaskStoreError("invalid_status");
    }
    normalized.status = input.status as TaskStatus;
  }
  if (hasOwn(input, "proactiveChat")) {
    fieldCount += 1;
    normalized.proactiveChat = normalizeProactiveChat(input.proactiveChat, true);
  }
  if (fieldCount === 0) throw new TaskStoreError("no_changes");
  return normalized;
}

function normalizeOptionalUpdateField(raw: unknown, field: string): string | null {
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new TaskStoreError("invalid_optional_field", undefined, field);
  }
  const trimmed = raw.trim();
  return trimmed || null;
}

function applyOptionalField(
  task: Task,
  changes: TaskUpdateInput,
  field: "description" | "location"
): void {
  if (!hasOwn(changes, field)) return;
  const value = changes[field];
  if (value === null || value === undefined) delete task[field];
  else task[field] = value;
}

function normalizeTaskId(raw: unknown): string {
  const taskId = typeof raw === "string" ? raw.trim() : "";
  if (!taskId) throw new TaskStoreError("invalid_task_id");
  return taskId;
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function normalizeRrule(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toUpperCase();
  if (!value || value.startsWith("RRULE:") || value.includes("\n") || value.includes("\r")) return null;
  const properties = new Map<string, string>();
  for (const segment of value.split(";")) {
    const separator = segment.indexOf("=");
    if (separator <= 0 || separator === segment.length - 1) return null;
    const key = segment.slice(0, separator);
    const propertyValue = segment.slice(separator + 1);
    if (!/^[A-Z][A-Z0-9-]*$/.test(key) || !/^[A-Z0-9,+-]+$/.test(propertyValue)) return null;
    if (properties.has(key)) return null;
    properties.set(key, propertyValue);
  }
  const frequency = properties.get("FREQ");
  if (!frequency || !RRULE_FREQUENCIES.has(frequency)) return null;
  return Array.from(properties, ([key, propertyValue]) => `${key}=${propertyValue}`).join(";");
}

function normalizeExcludeDates(raw: unknown, ruleIndex: number): string[] {
  if (!Array.isArray(raw)) throw new TaskStoreError("invalid_exclude_date", ruleIndex, String(raw));
  const dates: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const value = typeof item === "string" ? item.trim() : String(item);
    const parsed = parseProjectTime(value);
    if (!parsed || parsed.kind !== "date") {
      throw new TaskStoreError("invalid_exclude_date", ruleIndex, value);
    }
    if (seen.has(value)) throw new TaskStoreError("duplicate_exclude_date", ruleIndex, value);
    seen.add(value);
    dates.push(value);
  }
  return dates;
}

function parseProjectTime(value: string): ParsedProjectTime | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] === undefined ? 0 : Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);
  if (year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59) return null;
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hour, minute, 0, 0);
  if (
    date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
    date.getHours() !== hour || date.getMinutes() !== minute
  ) return null;
  return { kind: match[4] === undefined ? "date" : "date-time", timestamp: date.getTime() };
}

function loadStore(userId: string): Task[] {
  const filePath = getTaskFilePath(userId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "")) as unknown;
    if (!Array.isArray(parsed)) throw new Error("invalid task store shape");
    return parsed as Task[];
  } catch (error) {
    logger.error("读取 Task 数据失败", { userId, filePath, error: String(error) });
    throw new TaskStoreError("read_failed");
  }
}

function saveStore(userId: string, tasks: Task[]): void {
  const filePath = getTaskFilePath(userId);
  const directory = path.dirname(filePath);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(tasks, null, 2)}\n`, "utf-8");
    fs.renameSync(tempPath, filePath);
    notifyDataChange(userId, "schedule");
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    logger.error("保存 Task 数据失败", { userId, filePath, error: String(error) });
    throw new TaskStoreError("write_failed");
  }
}

function getTaskFilePath(userId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new TaskStoreError("invalid_user_id");
  const userRoot = path.resolve(storageRoot, userId);
  const relative = path.relative(storageRoot, userRoot);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new TaskStoreError("invalid_user_id");
  }
  return path.join(userRoot, "schedule", "task", "tasks.json");
}

function optionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeUrgency(raw: unknown): Urgency {
  if (raw === undefined) return "正常";
  if (typeof raw !== "string" || !TASK_URGENCIES.has(raw as Urgency)) {
    throw new TaskStoreError("invalid_urgency");
  }
  return raw as Urgency;
}

function normalizeTimeRule(raw: unknown, ruleIndex: number): TimeRule {
  const rule = isRecord(raw) ? raw : {};
  const startAt = typeof rule.startAt === "string" ? rule.startAt.trim() : "";
  const endAt = typeof rule.endAt === "string" ? rule.endAt.trim() : "";
  const parsedStart = parseProjectTime(startAt);
  const parsedEnd = parseProjectTime(endAt);
  if (!parsedStart) throw new TaskStoreError("invalid_start_at", ruleIndex);
  if (!parsedEnd) throw new TaskStoreError("invalid_end_at", ruleIndex);
  if (parsedStart.kind !== parsedEnd.kind) {
    throw new TaskStoreError("inconsistent_time_format", ruleIndex);
  }
  if (parsedEnd.timestamp < parsedStart.timestamp) {
    throw new TaskStoreError("invalid_time_order", ruleIndex);
  }

  const normalized: TimeRule = { startAt, endAt };
  if (rule.rrule !== undefined) {
    const rrule = normalizeRrule(rule.rrule);
    if (!rrule) throw new TaskStoreError("invalid_rrule", ruleIndex);
    normalized.rrule = rrule;
  }
  if (rule.excludeTimes !== undefined) {
    if (!Array.isArray(rule.excludeTimes) || !rule.excludeTimes.every(value =>
      typeof value === "string" && parseProjectTime(value)?.kind === parsedStart.kind)) {
      throw new TaskStoreError("invalid_start_at", ruleIndex);
    }
    normalized.excludeTimes = [...new Set<string>(rule.excludeTimes)];
  }
  if (rule.movedFrom !== undefined) {
    if (normalized.rrule || typeof rule.movedFrom !== "string" || parseProjectTime(rule.movedFrom)?.kind !== parsedStart.kind) {
      throw new TaskStoreError("invalid_start_at", ruleIndex);
    }
    normalized.movedFrom = rule.movedFrom;
  }
  if (rule.excludeDates !== undefined) {
    normalized.excludeDates = normalizeExcludeDates(rule.excludeDates, ruleIndex);
  }
  return normalized;
}
