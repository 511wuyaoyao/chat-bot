/**
 * Marker 主动对话的触发台账。
 * marker 不生成交付、没有状态可依赖，因此单独记录「哪些实例已经开口过」，避免重启后重复发言。
 * 与 markers.json 同目录：data/<userId>/schedule/marker/marker-fires.json
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../../../utils/logger";
import { nowLocal, shiftDateKey } from "../../../utils/time-utils";
import { MarkerStoreError, resolveMarkerDirForUser } from "./marker-store";

export interface MarkerFireRecord {
  /** 已开口的实例，格式 `marker:<markerId>:<scheduledAt>`。 */
  occurrenceId: string;
  /** 开口时间，YYYY-MM-DD HH:MM。 */
  firedAt: string;
}

interface MarkerFireStore {
  schemaVersion: number;
  fires: MarkerFireRecord[];
}

const RECORD_SCHEMA_VERSION = 1;
const FILE_NAME = "marker-fires.json";

/**
 * 读取已开口的实例集合。
 * 文件缺失返回空集；损坏只记日志并按空集处理（最坏多发一条），下一次写入会整体重写修复。
 */
export function listFiredMarkerOccurrences(userId: string): Set<string> {
  const filePath = getFireFilePath(userId);
  if (!fs.existsSync(filePath)) return new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "")) as unknown;
    if (!isRecord(parsed) || parsed.schemaVersion !== RECORD_SCHEMA_VERSION || !Array.isArray(parsed.fires)) {
      throw new Error("invalid marker fire store shape");
    }
    const ids = new Set<string>();
    for (const record of parsed.fires as MarkerFireRecord[]) {
      if (isRecord(record) && typeof record.occurrenceId === "string" && record.occurrenceId) {
        ids.add(record.occurrenceId);
      }
    }
    return ids;
  } catch (error) {
    logger.error("读取 Marker 主动对话台账失败，按空台账处理", { userId, filePath, error: String(error) });
    return new Set();
  }
}

/**
 * 追加触发记录并原子落盘。
 * 只保留「今天 + 昨天」的记录：覆盖任意合法窗口（最长 1 小时）与全天实例的跨日场景，文件体积有界。
 * 写入失败抛错，调用方据此决定本轮不发言（宁缺勿重）。
 */
export function recordMarkerFires(
  userId: string,
  occurrenceIds: string[],
  firedAt = nowLocal()
): void {
  if (occurrenceIds.length === 0) return;
  const filePath = getFireFilePath(userId);
  const keptFrom = shiftDateKey(firedAt.slice(0, 10), -1);
  const existing = readRawFires(userId).filter((record) => record.firedAt.slice(0, 10) >= keptFrom);
  const seen = new Set(existing.map((record) => record.occurrenceId));
  for (const occurrenceId of occurrenceIds) {
    if (seen.has(occurrenceId)) continue;
    seen.add(occurrenceId);
    existing.push({ occurrenceId, firedAt });
  }
  saveStore(filePath, userId, { schemaVersion: RECORD_SCHEMA_VERSION, fires: existing });
}

function readRawFires(userId: string): MarkerFireRecord[] {
  const filePath = getFireFilePath(userId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "")) as unknown;
    if (!isRecord(parsed) || parsed.schemaVersion !== RECORD_SCHEMA_VERSION || !Array.isArray(parsed.fires)) {
      return [];
    }
    return (parsed.fires as MarkerFireRecord[]).filter(
      (record) => isRecord(record) && typeof record.occurrenceId === "string" && typeof record.firedAt === "string"
    );
  } catch {
    return [];
  }
}

function saveStore(filePath: string, userId: string, store: MarkerFireStore): void {
  const directory = path.dirname(filePath);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    logger.error("保存 Marker 主动对话台账失败", { userId, filePath, error: String(error) });
    throw new MarkerStoreError("write_failed");
  }
}

function getFireFilePath(userId: string): string {
  return path.join(resolveMarkerDirForUser(userId), FILE_NAME);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
