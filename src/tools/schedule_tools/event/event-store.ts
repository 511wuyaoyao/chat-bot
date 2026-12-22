/**
 * Event JSON 存储与创建逻辑。
 * 负责运行时校验、ID 和时间戳生成，以及 events.json 的原子写入。
 */

import { randomUUID } from "node:crypto";
import { notifyDataChange } from "../../../utils/output";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../../../utils/logger";
import { nowLocal } from "../../../utils/time-utils";
import { deleteReminderForOwner } from "../reminder/output";
import type { Urgency } from "../types";
import type {
  Event,
  EventStatus,
  EventTimeRule,
} from "./types";

export type EventStoreErrorCode =
  | "invalid_title"
  | "time_rules_required"
  | "invalid_start_at"
  | "invalid_end_at"
  | "inconsistent_time_format"
  | "invalid_time_order"
  | "invalid_duration"
  | "invalid_rrule"
  | "non_uniform_rrule"
  | "recurring_exclude_dates"
  | "invalid_exclude_date"
  | "duplicate_exclude_date"
  | "invalid_urgency"
  | "invalid_status"
  | "invalid_proactive_chat"
  | "invalid_event_id"
  | "event_not_found"
  | "no_changes"
  | "invalid_optional_field"
  | "invalid_user_id"
  | "read_failed"
  | "write_failed";

/** 可映射为工具返回文案的 Event 创建或存储错误。 */
export class EventStoreError extends Error {
  constructor(
    readonly code: EventStoreErrorCode,
    readonly ruleIndex?: number,
    readonly value?: string
  ) {
    super(code);
    this.name = "EventStoreError";
  }
}

type ParsedProjectTime = { kind: "date" | "date-time"; timestamp: number };

const RRULE_FREQUENCIES = new Set([
  "MINUTELY",
  "HOURLY",
  "DAILY",
  "WEEKLY",
]);
const RRULE_FIELDS = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY"]);
const EVENT_URGENCIES = new Set<Urgency>(["宽松", "正常", "优先", "紧急"]);
const EVENT_STATUSES = new Set<EventStatus>(["confirmed", "completed", "cancelled"]);

let storageRoot = path.resolve(process.cwd(), "data");

/** 创建并持久化一个 Event；同一次调用只执行一次同步原子写入。 */
export function createEvent(
  userId: string,
  rawInput: unknown,
  createdAt = nowLocal()
): Event {
  const input = normalizeCreateInput(rawInput);
  const events = loadStore(userId);
  let id = `evt_${randomUUID()}`;
  while (events.some((event) => event.id === id)) id = `evt_${randomUUID()}`;

  const event: Event = {
    id,
    title: input.title,
    timeRules: input.timeRules,
    urgency: input.urgency,
    status: "confirmed",
    createdAt,
    updatedAt: createdAt,
  };
  if (input.description !== undefined) event.description = input.description;
  if (input.sourceText !== undefined) event.sourceText = input.sourceText;
  if (input.location !== undefined) event.location = input.location;
  // 主动对话只在开启时落字段；关闭时 events.json 里不存在该字段
  if (input.proactiveChat === true) event.proactiveChat = true;

  events.push(event);
  saveStore(userId, events);
  return event;
}

/** 每次从磁盘读取最新 Event，避免前端或其他进程读取时受到内存缓存影响。 */
export function readEvents(userId: string): Event[] {
  return loadStore(userId);
}

/** 按 ID 局部更新 Event；timeRules 一旦提供就整体替换，不做按项合并。 */
export function updateEvent(
  userId: string,
  eventId: string,
  rawChanges: unknown,
  updatedAt = nowLocal()
): Event {
  const normalizedId = normalizeEventId(eventId);
  const changes = normalizeUpdateInput(rawChanges);
  const events = loadStore(userId);
  const index = events.findIndex((event) => event.id === normalizedId);
  if (index < 0) throw new EventStoreError("event_not_found", undefined, normalizedId);

  const current = events[index];
  const updated: Event = { ...current, updatedAt };
  if (changes.title !== undefined) updated.title = changes.title;
  if (changes.timeRules !== undefined) updated.timeRules = changes.timeRules;
  if (changes.urgency !== undefined) updated.urgency = changes.urgency;
  if (changes.status !== undefined) updated.status = changes.status;
  if (changes.proactiveChat === true) updated.proactiveChat = true;
  else if (changes.proactiveChat === null) delete updated.proactiveChat;
  applyOptionalField(updated, changes, "description");
  applyOptionalField(updated, changes, "location");

  events[index] = updated;
  saveStore(userId, events);
  return updated;
}

/** 按 ID 物理删除 Event，并返回被删除对象。 */
export function deleteEvent(userId: string, eventId: string): Event {
  const normalizedId = normalizeEventId(eventId);
  const events = loadStore(userId);
  const index = events.findIndex((event) => event.id === normalizedId);
  if (index < 0) throw new EventStoreError("event_not_found", undefined, normalizedId);

  const [deleted] = events.splice(index, 1);
  saveStore(userId, events);
  try {
    deleteReminderForOwner(userId, "event", deleted.id);
  } catch (error) {
    logger.error("删除 Event 后清理 Reminder 失败", { userId, eventId: deleted.id, error: String(error) });
  }
  return deleted;
}

/** 测试专用：把 Event 存储根目录切换到临时目录。 */
export function setEventStorageRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
}

/** 测试专用：恢复默认 Event 存储根目录。 */
export function clearEventStoreForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
}

function normalizeCreateInput(
  rawInput: unknown
): Pick<
  Event,
  "title" | "description" | "sourceText" | "location" | "timeRules" | "urgency" | "proactiveChat"
> {
  const input = isRecord(rawInput) ? rawInput : {};
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) throw new EventStoreError("invalid_title");

  if (!Array.isArray(input.timeRules) || input.timeRules.length === 0) {
    throw new EventStoreError("time_rules_required");
  }

  const normalized: Pick<
    Event,
    "title" | "description" | "sourceText" | "location" | "timeRules" | "urgency" | "proactiveChat"
  > = {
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
  if (typeof raw !== "boolean") throw new EventStoreError("invalid_proactive_chat");
  return raw ? true : null;
}

type EventUpdateInput = Partial<
  Pick<Event, "title" | "timeRules" | "urgency" | "status">
> & {
  description?: string | null;
  location?: string | null;
  proactiveChat?: boolean | null;
};

function normalizeUpdateInput(rawChanges: unknown): EventUpdateInput {
  const input = isRecord(rawChanges) ? rawChanges : {};
  const normalized: EventUpdateInput = {};
  let fieldCount = 0;

  if (hasOwn(input, "title")) {
    fieldCount += 1;
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) throw new EventStoreError("invalid_title");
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
      throw new EventStoreError("time_rules_required");
    }
    normalized.timeRules = input.timeRules.map((rule, index) => normalizeTimeRule(rule, index));
  }
  if (hasOwn(input, "urgency")) {
    fieldCount += 1;
    normalized.urgency = normalizeUrgency(input.urgency);
  }
  if (hasOwn(input, "status")) {
    fieldCount += 1;
    if (typeof input.status !== "string" || !EVENT_STATUSES.has(input.status as EventStatus)) {
      throw new EventStoreError("invalid_status");
    }
    normalized.status = input.status as EventStatus;
  }
  if (hasOwn(input, "proactiveChat")) {
    fieldCount += 1;
    normalized.proactiveChat = normalizeProactiveChat(input.proactiveChat, true);
  }
  if (fieldCount === 0) throw new EventStoreError("no_changes");
  return normalized;
}

function normalizeOptionalUpdateField(raw: unknown, field: string): string | null {
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new EventStoreError("invalid_optional_field", undefined, field);
  }
  const trimmed = raw.trim();
  return trimmed || null;
}

function applyOptionalField(
  event: Event,
  changes: EventUpdateInput,
  field: "description" | "location"
): void {
  if (!hasOwn(changes, field)) return;
  const value = changes[field];
  if (value === null || value === undefined) delete event[field];
  else event[field] = value;
}

function normalizeEventId(raw: unknown): string {
  const eventId = typeof raw === "string" ? raw.trim() : "";
  if (!eventId) throw new EventStoreError("invalid_event_id");
  return eventId;
}

function normalizeUrgency(raw: unknown): Urgency {
  if (raw === undefined) return "正常";
  if (typeof raw !== "string" || !EVENT_URGENCIES.has(raw as Urgency)) {
    throw new EventStoreError("invalid_urgency");
  }
  return raw as Urgency;
}

function normalizeTimeRule(raw: unknown, ruleIndex: number): EventTimeRule {
  const rule = isRecord(raw) ? raw : {};
  const startAt = typeof rule.startAt === "string" ? rule.startAt.trim() : "";
  const endAt = typeof rule.endAt === "string" ? rule.endAt.trim() : "";
  const parsedStart = parseProjectTime(startAt);
  const parsedEnd = parseProjectTime(endAt);
  if (!parsedStart) throw new EventStoreError("invalid_start_at", ruleIndex);
  if (!parsedEnd) throw new EventStoreError("invalid_end_at", ruleIndex);
  if (parsedStart.kind !== parsedEnd.kind) {
    throw new EventStoreError("inconsistent_time_format", ruleIndex);
  }
  if (parsedEnd.timestamp < parsedStart.timestamp) {
    throw new EventStoreError("invalid_time_order", ruleIndex);
  }
  if (!Number.isInteger(rule.durationMinutes) || Number(rule.durationMinutes) <= 0) {
    throw new EventStoreError("invalid_duration", ruleIndex);
  }

  const normalized: EventTimeRule = {
    startAt,
    endAt,
    durationMinutes: Number(rule.durationMinutes),
  };
  if (rule.rrule !== undefined) {
    const rrule = normalizeRrule(rule.rrule, ruleIndex);
    if (!rrule) throw new EventStoreError("invalid_rrule", ruleIndex);
    normalized.rrule = rrule;
  }
  if (rule.excludeTimes !== undefined) {
    if (!Array.isArray(rule.excludeTimes) || !rule.excludeTimes.every(value =>
      typeof value === "string" && parseProjectTime(value)?.kind === parsedStart.kind)) {
      throw new EventStoreError("invalid_start_at", ruleIndex);
    }
    normalized.excludeTimes = [...new Set<string>(rule.excludeTimes)];
  }
  if (rule.movedFrom !== undefined) {
    if (normalized.rrule || typeof rule.movedFrom !== "string" || parseProjectTime(rule.movedFrom)?.kind !== parsedStart.kind) {
      throw new EventStoreError("invalid_start_at", ruleIndex);
    }
    normalized.movedFrom = rule.movedFrom;
  }
  if (rule.excludeDates !== undefined) {
    normalized.excludeDates = normalizeExcludeDates(rule.excludeDates, ruleIndex);
    if (normalized.rrule && normalized.excludeDates.length > 0) {
      throw new EventStoreError("recurring_exclude_dates", ruleIndex);
    }
  }
  return normalized;
}

function normalizeRrule(raw: unknown, ruleIndex: number): string | null {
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
  if (!frequency) return null;
  if (!RRULE_FREQUENCIES.has(frequency)) {
    throw new EventStoreError("non_uniform_rrule", ruleIndex);
  }
  if (
    [...properties.keys()].some((key) => !RRULE_FIELDS.has(key)) ||
    (properties.has("BYDAY") &&
      (frequency !== "WEEKLY" || !/^(MO|TU|WE|TH|FR|SA|SU)$/.test(properties.get("BYDAY")!))) ||
    (properties.has("INTERVAL") && !/^[1-9]\d*$/.test(properties.get("INTERVAL")!)) ||
    (properties.has("COUNT") && !/^[1-9]\d*$/.test(properties.get("COUNT")!))
  ) {
    throw new EventStoreError("non_uniform_rrule", ruleIndex);
  }
  return Array.from(properties, ([key, propertyValue]) => `${key}=${propertyValue}`).join(";");
}

function normalizeExcludeDates(raw: unknown, ruleIndex: number): string[] {
  if (!Array.isArray(raw)) throw new EventStoreError("invalid_exclude_date", ruleIndex, String(raw));
  const dates: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const value = typeof item === "string" ? item.trim() : String(item);
    const parsed = parseProjectTime(value);
    if (!parsed || parsed.kind !== "date") {
      throw new EventStoreError("invalid_exclude_date", ruleIndex, value);
    }
    if (seen.has(value)) throw new EventStoreError("duplicate_exclude_date", ruleIndex, value);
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
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return { kind: match[4] === undefined ? "date" : "date-time", timestamp: date.getTime() };
}

function loadStore(userId: string): Event[] {
  const filePath = getEventFilePath(userId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error("invalid event store shape");
    }
    return parsed as Event[];
  } catch (error) {
    logger.error("读取 Event 数据失败", { userId, filePath, error: String(error) });
    throw new EventStoreError("read_failed");
  }
}

function saveStore(userId: string, events: Event[]): void {
  const filePath = getEventFilePath(userId);
  const directory = path.dirname(filePath);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(events, null, 2)}\n`, "utf-8");
    fs.renameSync(tempPath, filePath);
    notifyDataChange(userId, "schedule");
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    logger.error("保存 Event 数据失败", { userId, filePath, error: String(error) });
    throw new EventStoreError("write_failed");
  }
}

function getEventFilePath(userId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new EventStoreError("invalid_user_id");
  const userRoot = path.resolve(storageRoot, userId);
  const relative = path.relative(storageRoot, userRoot);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new EventStoreError("invalid_user_id");
  }
  return path.join(userRoot, "schedule", "event", "events.json");
}

function optionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}
