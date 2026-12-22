/**
 * Marker JSON 存储与创建逻辑。
 * 负责运行时校验、ID 和时间戳生成，以及 markers.json 的原子写入。
 */

import { randomUUID } from "node:crypto";
import { notifyDataChange } from "../../../utils/output";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../../../utils/logger";
import { nowLocal } from "../../../utils/time-utils";
import type { TimeRule, Urgency } from "../types";
import type { Marker } from "./types";

export type MarkerStoreErrorCode =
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
  | "invalid_proactive_chat"
  | "invalid_optional_field"
  | "invalid_marker_id"
  | "marker_not_found"
  | "no_changes"
  | "invalid_user_id"
  | "read_failed"
  | "write_failed";

/** 可映射为工具返回文案的 Marker 创建或存储错误。 */
export class MarkerStoreError extends Error {
  constructor(
    readonly code: MarkerStoreErrorCode,
    readonly ruleIndex?: number,
    readonly value?: string
  ) {
    super(code);
    this.name = "MarkerStoreError";
  }
}

type ParsedProjectTime = { kind: "date" | "date-time"; timestamp: number };

type MarkerCreateInput = Pick<
  Marker,
  "title" | "description" | "sourceText" | "location" | "timeRules" | "urgency" | "proactiveChat"
>;

const RRULE_FREQUENCIES = new Set([
  "SECONDLY",
  "MINUTELY",
  "HOURLY",
  "DAILY",
  "WEEKLY",
  "MONTHLY",
  "YEARLY",
]);
const MARKER_URGENCIES = new Set<Urgency>(["宽松", "正常", "优先", "紧急"]);

let storageRoot = path.resolve(process.cwd(), "data");

/** 交易来源由同步插件写入，用户工具不得伪造来源或修改对应标记。 */
export function isTransactionMarker(marker: Pick<Marker, "sourceText">): boolean {
  return marker.sourceText?.startsWith("yimu-bill:") === true;
}

export function isProtectedMarker(userId: string, markerId: unknown): boolean {
  const id = normalizeMarkerId(markerId);
  return readMarkers(userId).some(marker => marker.id === id && isTransactionMarker(marker));
}

/** 创建并持久化一个 Marker；同一次调用只执行一次同步原子写入。 */
export function createMarker(
  userId: string,
  rawInput: unknown,
  createdAt = nowLocal()
): Marker {
  const input = normalizeCreateInput(rawInput);
  const markers = loadStore(userId);
  let id = `mkr_${randomUUID()}`;
  while (markers.some((marker) => marker.id === id)) id = `mkr_${randomUUID()}`;

  const marker: Marker = {
    id,
    title: input.title,
    timeRules: input.timeRules,
    urgency: input.urgency,
    createdAt,
    updatedAt: createdAt,
  };
  if (input.description !== undefined) marker.description = input.description;
  if (input.sourceText !== undefined) marker.sourceText = input.sourceText;
  if (input.location !== undefined) marker.location = input.location;
  // 主动对话只在开启时落字段；关闭时 markers.json 里不存在该字段
  if (input.proactiveChat === true) marker.proactiveChat = true;

  markers.push(marker);
  saveStore(userId, markers);
  return marker;
}

/** 每次从磁盘读取最新 Marker，避免前端或其他进程读取时受到内存缓存影响。 */
export function readMarkers(userId: string): Marker[] {
  return loadStore(userId);
}

/**
 * 按 ID 局部更新 Marker；timeRules 一旦提供就整体替换，不做按项合并。
 * Marker 没有 status 和 durationMinutes，这两个字段永远不会被写入。
 */
export function updateMarker(
  userId: string,
  markerId: string,
  rawChanges: unknown,
  updatedAt = nowLocal()
): Marker {
  const normalizedId = normalizeMarkerId(markerId);
  const changes = normalizeUpdateInput(rawChanges);
  const markers = loadStore(userId);
  const index = markers.findIndex((marker) => marker.id === normalizedId);
  if (index < 0) throw new MarkerStoreError("marker_not_found", undefined, normalizedId);

  const current = markers[index];
  const updated: Marker = { ...current, updatedAt };
  if (changes.title !== undefined) updated.title = changes.title;
  if (changes.timeRules !== undefined) updated.timeRules = changes.timeRules;
  if (changes.urgency !== undefined) updated.urgency = changes.urgency;
  if (changes.proactiveChat === true) updated.proactiveChat = true;
  else if (changes.proactiveChat === null) delete updated.proactiveChat;
  applyOptionalField(updated, changes, "description");
  applyOptionalField(updated, changes, "location");

  markers[index] = updated;
  saveStore(userId, markers);
  return updated;
}

/** 按 ID 物理删除 Marker，并返回被删除对象。 */
export function deleteMarker(userId: string, markerId: string): Marker {
  const normalizedId = normalizeMarkerId(markerId);
  const markers = loadStore(userId);
  const index = markers.findIndex((marker) => marker.id === normalizedId);
  if (index < 0) throw new MarkerStoreError("marker_not_found", undefined, normalizedId);
  const [deleted] = markers.splice(index, 1);
  saveStore(userId, markers);
  return deleted;
}

/** 测试专用：把 Marker 存储根目录切换到临时目录。 */
export function setMarkerStorageRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
}

/** 测试专用：恢复默认 Marker 存储根目录。 */
export function clearMarkerStoreForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
}

function normalizeCreateInput(rawInput: unknown): MarkerCreateInput {
  const input = isRecord(rawInput) ? rawInput : {};
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) throw new MarkerStoreError("invalid_title");

  if (!Array.isArray(input.timeRules) || input.timeRules.length === 0) {
    throw new MarkerStoreError("time_rules_required");
  }

  const normalized: MarkerCreateInput = {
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
  if (typeof raw !== "boolean") throw new MarkerStoreError("invalid_proactive_chat");
  return raw ? true : null;
}

type MarkerUpdateInput = Partial<Pick<Marker, "title" | "timeRules" | "urgency">> & {
  description?: string | null;
  location?: string | null;
  proactiveChat?: boolean | null;
};

function normalizeUpdateInput(rawChanges: unknown): MarkerUpdateInput {
  const input = isRecord(rawChanges) ? rawChanges : {};
  const normalized: MarkerUpdateInput = {};
  let fieldCount = 0;

  if (hasOwn(input, "title")) {
    fieldCount += 1;
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) throw new MarkerStoreError("invalid_title");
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
      throw new MarkerStoreError("time_rules_required");
    }
    normalized.timeRules = input.timeRules.map((rule, index) => normalizeTimeRule(rule, index));
  }
  if (hasOwn(input, "urgency")) {
    fieldCount += 1;
    normalized.urgency = normalizeUrgency(input.urgency);
  }
  if (hasOwn(input, "proactiveChat")) {
    fieldCount += 1;
    normalized.proactiveChat = normalizeProactiveChat(input.proactiveChat, true);
  }
  if (fieldCount === 0) throw new MarkerStoreError("no_changes");
  return normalized;
}

function normalizeOptionalUpdateField(raw: unknown, field: string): string | null {
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new MarkerStoreError("invalid_optional_field", undefined, field);
  }
  const trimmed = raw.trim();
  return trimmed || null;
}

function applyOptionalField(
  marker: Marker,
  changes: MarkerUpdateInput,
  field: "description" | "location"
): void {
  if (!hasOwn(changes, field)) return;
  const value = changes[field];
  if (value === null || value === undefined) delete marker[field];
  else marker[field] = value;
}

function normalizeMarkerId(raw: unknown): string {
  const markerId = typeof raw === "string" ? raw.trim() : "";
  if (!markerId) throw new MarkerStoreError("invalid_marker_id");
  return markerId;
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function normalizeUrgency(raw: unknown): Urgency {
  if (raw === undefined) return "正常";
  if (typeof raw !== "string" || !MARKER_URGENCIES.has(raw as Urgency)) {
    throw new MarkerStoreError("invalid_urgency");
  }
  return raw as Urgency;
}

/** Marker 的规则只有时间点，不校验持续时间。 */
function normalizeTimeRule(raw: unknown, ruleIndex: number): TimeRule {
  const rule = isRecord(raw) ? raw : {};
  const startAt = typeof rule.startAt === "string" ? rule.startAt.trim() : "";
  const endAt = typeof rule.endAt === "string" ? rule.endAt.trim() : "";
  const parsedStart = parseProjectTime(startAt);
  const parsedEnd = parseProjectTime(endAt);
  if (!parsedStart) throw new MarkerStoreError("invalid_start_at", ruleIndex);
  if (!parsedEnd) throw new MarkerStoreError("invalid_end_at", ruleIndex);
  if (parsedStart.kind !== parsedEnd.kind) {
    throw new MarkerStoreError("inconsistent_time_format", ruleIndex);
  }
  if (parsedEnd.timestamp < parsedStart.timestamp) {
    throw new MarkerStoreError("invalid_time_order", ruleIndex);
  }

  const normalized: TimeRule = { startAt, endAt };
  if (rule.rrule !== undefined) {
    const rrule = normalizeRrule(rule.rrule);
    if (!rrule) throw new MarkerStoreError("invalid_rrule", ruleIndex);
    normalized.rrule = rrule;
  }
  if (rule.excludeDates !== undefined) {
    normalized.excludeDates = normalizeExcludeDates(rule.excludeDates, ruleIndex);
  }
  return normalized;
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
  if (!Array.isArray(raw)) throw new MarkerStoreError("invalid_exclude_date", ruleIndex, String(raw));
  const dates: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const value = typeof item === "string" ? item.trim() : String(item);
    const parsed = parseProjectTime(value);
    if (!parsed || parsed.kind !== "date") {
      throw new MarkerStoreError("invalid_exclude_date", ruleIndex, value);
    }
    if (seen.has(value)) throw new MarkerStoreError("duplicate_exclude_date", ruleIndex, value);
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

function loadStore(userId: string): Marker[] {
  const filePath = getMarkerFilePath(userId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error("invalid marker store shape");
    }
    return parsed as Marker[];
  } catch (error) {
    logger.error("读取 Marker 数据失败", { userId, filePath, error: String(error) });
    throw new MarkerStoreError("read_failed");
  }
}

function saveStore(userId: string, markers: Marker[]): void {
  const filePath = getMarkerFilePath(userId);
  const directory = path.dirname(filePath);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(markers, null, 2)}\n`, "utf-8");
    fs.renameSync(tempPath, filePath);
    notifyDataChange(userId, "schedule");
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    logger.error("保存 Marker 数据失败", { userId, filePath, error: String(error) });
    throw new MarkerStoreError("write_failed");
  }
}

function getMarkerFilePath(userId: string): string {
  return path.join(resolveMarkerDirForUser(userId), "markers.json");
}

/**
 * 供同目录的主动对话台账（marker-fire-store）复用：解析用户的 schedule/marker 目录。
 * 与 markers.json 共用同一个存储根，因此 setMarkerStorageRootForTest 同时覆盖台账。
 */
export function resolveMarkerDirForUser(userId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new MarkerStoreError("invalid_user_id");
  const userRoot = path.resolve(storageRoot, userId);
  const relative = path.relative(storageRoot, userRoot);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new MarkerStoreError("invalid_user_id");
  }
  return path.join(userRoot, "schedule", "marker");
}

function optionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
