/**
 * ActivityRecord 的校验、单用户 JSON 存储与增删改查。
 */

import { randomUUID } from "node:crypto";
import { notifyDataChange } from "../../../utils/output";
import fs from "node:fs";
import path from "node:path";
import { logger, nowLocal } from "../../../utils/output";
import type { ActivityRecord, RecordCategory, RecordOrigin, RecordTimeAccuracy, RecordVerificationStatus } from "./types";

export type RecordStoreErrorCode =
  | "invalid_user_id" | "invalid_record_id" | "record_not_found" | "no_changes"
  | "invalid_activity" | "invalid_category" | "invalid_date" | "invalid_time" | "missing_time_range" | "invalid_time_order"
  | "invalid_time_accuracy" | "invalid_origin" | "invalid_evidence"
  | "invalid_verification_status" | "invalid_optional_field" | "origin_requires_evidence"
  | "inferred_cannot_start_confirmed" | "read_failed" | "write_failed";

export class RecordStoreError extends Error {
  constructor(readonly code: RecordStoreErrorCode, readonly value?: string) {
    super(code);
    this.name = "RecordStoreError";
  }
}

const ORIGINS = new Set<RecordOrigin>(["user_requested", "user_stated", "agent_inferred", "device_observed"]);
const CATEGORIES = new Set<RecordCategory>(["sleep", "exercise", "other"]);
const STATUSES = new Set<RecordVerificationStatus>(["unverified", "confirmed", "rejected"]);
const ACCURACIES = new Set<RecordTimeAccuracy>(["approximate", "exact"]);
let storageRoot = path.resolve(process.cwd(), "data");

export type DeviceRecordInput = Pick<ActivityRecord,
  "activity" | "category" | "occurredOn" | "startAt" | "endAt" | "timeAccuracy" | "evidence" | "sourceRef"> &
  Partial<Pick<ActivityRecord, "description">>;

/** 设备主键作去重依据；一次同步只读写一次文件，已否定的记录不再激活。 */
export function upsertDeviceRecords(userId: string, inputs: DeviceRecordInput[], updatedAt = nowLocal()):
  { created: number; updated: number } {
  const records = loadStore(userId);
  const bySource = new Map(records.filter((record) => record.origin === "device_observed" && record.sourceRef)
    .map((record) => [record.sourceRef, record]));
  let created = 0;
  let updated = 0;
  for (const input of inputs) {
    const activity = requiredText(input.activity, "invalid_activity");
    const category = parseCategory(input.category);
    const evidence = requiredText(input.evidence, "invalid_evidence");
    const sourceRef = requiredText(input.sourceRef, "invalid_evidence");
    const occurredOn = parseDate(input.occurredOn);
    const time = parseTimeFields(input, occurredOn);
    const description = optionalText(input.description, "description");
    const current = bySource.get(sourceRef);
    if (current) {
      if (current.verificationStatus === "rejected") continue;
      const changed = current.activity !== activity || current.category !== category || current.evidence !== evidence ||
        current.occurredOn !== occurredOn || current.startAt !== time.startAt ||
        current.endAt !== time.endAt || current.timeAccuracy !== time.timeAccuracy ||
        current.description !== description || current.verificationStatus !== "confirmed";
      if (!changed) continue;
      Object.assign(current, { activity, category, evidence, occurredOn, ...time, verificationStatus: "confirmed", updatedAt });
      if (description) current.description = description;
      else delete current.description;
      updated++;
      continue;
    }
    const record: ActivityRecord = {
      id: `rec_${randomUUID()}`, activity, category, evidence, sourceRef, occurredOn, ...time,
      origin: "device_observed", verificationStatus: "confirmed", createdAt: updatedAt, updatedAt,
    };
    if (description) record.description = description;
    records.push(record);
    bySource.set(sourceRef, record);
    created++;
  }
  if (created || updated) saveStore(userId, records);
  return { created, updated };
}

export function createRecord(userId: string, rawInput: unknown, createdAt = nowLocal()): ActivityRecord {
  const input = asRecord(rawInput);
  const activity = requiredText(input.activity, "invalid_activity");
  const category = parseCategory(input.category);
  const evidence = requiredText(input.evidence, "invalid_evidence");
  const origin = parseOrigin(input.origin);
  const occurredOn = parseDate(input.occurredOn);
  const time = parseTimeFields(input, occurredOn);
  const requestedStatus = input.verificationStatus === undefined
    ? (origin === "agent_inferred" ? "unverified" : "confirmed")
    : parseStatus(input.verificationStatus);
  if (requestedStatus === "rejected") throw new RecordStoreError("invalid_verification_status");
  if (origin === "agent_inferred" && requestedStatus === "confirmed") {
    throw new RecordStoreError("inferred_cannot_start_confirmed");
  }
  const records = loadStore(userId);
  const record: ActivityRecord = {
    id: `rec_${randomUUID()}`,
    activity,
    category,
    occurredOn,
    ...time,
    origin,
    evidence,
    verificationStatus: requestedStatus,
    createdAt,
    updatedAt: createdAt,
  };
  const description = optionalText(input.description, "description");
  const sourceRef = optionalText(input.sourceRef, "sourceRef");
  if (description) record.description = description;
  if (sourceRef) record.sourceRef = sourceRef;
  records.push(record);
  saveStore(userId, records);
  return record;
}

export function readRecords(userId: string): ActivityRecord[] {
  return loadStore(userId);
}

export function updateRecord(userId: string, recordId: unknown, rawChanges: unknown, updatedAt = nowLocal()): ActivityRecord {
  const id = parseId(recordId);
  const changes = asRecord(rawChanges);
  const allowed = ["activity", "category", "description", "occurredOn", "startAt", "endAt", "timeAccuracy", "origin", "evidence", "sourceRef", "verificationStatus"];
  if (!allowed.some((key) => Object.prototype.hasOwnProperty.call(changes, key))) {
    throw new RecordStoreError("no_changes");
  }
  const records = loadStore(userId);
  const index = records.findIndex((record) => record.id === id);
  if (index < 0) throw new RecordStoreError("record_not_found", id);
  const current = records[index];
  const updated: ActivityRecord = { ...current, updatedAt };
  if (has(changes, "activity")) updated.activity = requiredText(changes.activity, "invalid_activity");
  if (has(changes, "category")) updated.category = parseCategory(changes.category);
  if (has(changes, "evidence")) updated.evidence = requiredText(changes.evidence, "invalid_evidence");
  if (has(changes, "origin")) {
    if (!has(changes, "evidence")) throw new RecordStoreError("origin_requires_evidence");
    updated.origin = parseOrigin(changes.origin);
    if (!has(changes, "verificationStatus")) {
      if (updated.origin === "agent_inferred") updated.verificationStatus = "unverified";
      if (updated.origin === "device_observed") updated.verificationStatus = "confirmed";
    }
  }
  if (has(changes, "verificationStatus")) updated.verificationStatus = parseStatus(changes.verificationStatus);
  if (has(changes, "occurredOn")) updated.occurredOn = parseDate(changes.occurredOn);
  const timeInput: Record<string, unknown> = {
    startAt: current.startAt,
    endAt: current.endAt,
    timeAccuracy: current.timeAccuracy,
  };
  for (const field of ["startAt", "endAt", "timeAccuracy"]) {
    if (has(changes, field)) timeInput[field] = changes[field];
  }
  const time = parseTimeFields(timeInput, updated.occurredOn);
  Object.assign(updated, time);
  for (const field of ["description", "sourceRef"] as const) {
    if (!has(changes, field)) continue;
    const value = optionalText(changes[field], field);
    if (value) updated[field] = value;
    else delete updated[field];
  }
  records[index] = updated;
  saveStore(userId, records);
  return updated;
}

export function deleteRecord(userId: string, recordId: unknown): ActivityRecord {
  const id = parseId(recordId);
  const records = loadStore(userId);
  const index = records.findIndex((record) => record.id === id);
  if (index < 0) throw new RecordStoreError("record_not_found", id);
  const [deleted] = records.splice(index, 1);
  saveStore(userId, records);
  return deleted;
}

export function setRecordStorageRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
}

export function clearRecordStorageRootForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
}

function parseTimeFields(input: Record<string, unknown>, occurredOn: string): Pick<ActivityRecord, "timeAccuracy" | "startAt" | "endAt"> {
  if (input.startAt === undefined || input.startAt === null || input.endAt === undefined || input.endAt === null) {
    throw new RecordStoreError("missing_time_range");
  }
  const startAt = parseDateTime(input.startAt);
  const endAt = parseDateTime(input.endAt);
  const accuracy = input.timeAccuracy === undefined ? "approximate" : input.timeAccuracy;
  if (typeof accuracy !== "string" || !ACCURACIES.has(accuracy as RecordTimeAccuracy)) {
    throw new RecordStoreError("invalid_time_accuracy");
  }
  if (startAt.slice(0, 10) !== occurredOn || endAt <= startAt) throw new RecordStoreError("invalid_time_order");
  return { timeAccuracy: accuracy as RecordTimeAccuracy, startAt, endAt };
}

function parseDate(value: unknown): string {
  if (typeof value !== "string" || !isValidDate(value)) throw new RecordStoreError("invalid_date");
  return value;
}

function parseDateTime(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value) || !isValidDate(value.slice(0, 10))) {
    throw new RecordStoreError("invalid_time");
  }
  const hour = Number(value.slice(11, 13));
  const minute = Number(value.slice(14, 16));
  if (hour > 23 || minute > 59) throw new RecordStoreError("invalid_time");
  return value;
}

function isValidDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  return year > 0 && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function parseOrigin(value: unknown): RecordOrigin {
  if (typeof value !== "string" || !ORIGINS.has(value as RecordOrigin)) throw new RecordStoreError("invalid_origin");
  return value as RecordOrigin;
}

function parseCategory(value: unknown): RecordCategory {
  if (typeof value !== "string" || !CATEGORIES.has(value as RecordCategory)) {
    throw new RecordStoreError("invalid_category");
  }
  return value as RecordCategory;
}

/** 兼容尚未迁移的旧 JSON；设备主键优先于自由文本。 */
function legacyCategory(record: ActivityRecord): RecordCategory {
  if (record.sourceRef?.startsWith("mihealth:fitness:sleep:")) return "sleep";
  if (record.sourceRef?.startsWith("mihealth:sport:")) return "exercise";
  if (record.activity === "睡眠" || record.activity === "睡觉") return "sleep";
  if (["运动", "户外骑行", "室内骑行", "跑步", "游泳", "健身"].includes(record.activity)) return "exercise";
  return "other";
}

function parseStatus(value: unknown): RecordVerificationStatus {
  if (typeof value !== "string" || !STATUSES.has(value as RecordVerificationStatus)) throw new RecordStoreError("invalid_verification_status");
  return value as RecordVerificationStatus;
}

function requiredText(value: unknown, code: "invalid_activity" | "invalid_evidence"): string {
  if (typeof value !== "string" || !value.trim()) throw new RecordStoreError(code);
  return value.trim();
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new RecordStoreError("invalid_optional_field", field);
  return value.trim() || undefined;
}

function parseId(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new RecordStoreError("invalid_record_id");
  return value.trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function has(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function filePathFor(userId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new RecordStoreError("invalid_user_id");
  return path.join(storageRoot, userId, "schedule", "life_record", "records.json");
}

function loadStore(userId: string): ActivityRecord[] {
  const filePath = filePathFor(userId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
    if (!Array.isArray(parsed)) throw new Error("invalid ActivityRecord store shape");
    return (parsed as ActivityRecord[]).map((record) => ({
      ...record,
      category: record.category === undefined ? legacyCategory(record) : parseCategory(record.category),
    }));
  } catch (error) {
    logger.error("读取时段记录失败", { userId, filePath, error: String(error) });
    throw new RecordStoreError("read_failed");
  }
}

function saveStore(userId: string, records: ActivityRecord[]): void {
  const filePath = filePathFor(userId);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(records, null, 2)}\n`, "utf8");
    fs.renameSync(tempPath, filePath);
    notifyDataChange(userId, "record");
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    logger.error("保存时段记录失败", { userId, filePath, error: String(error) });
    throw new RecordStoreError("write_failed");
  }
}
