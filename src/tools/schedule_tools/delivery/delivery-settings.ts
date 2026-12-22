/**
 * 日程交付运行设置。
 * 全局一份，保存在 data/delivery-settings.json，由前端「设置」页读写；
 * 不放进 src/config（那是 LLM/Agent 层的调参入口），也不随 person 拆分。
 */

import { randomUUID } from "node:crypto";
import { notifyDataChange } from "../../../utils/output";
import { notifyCalendarChange } from "./calendar-notifications";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../../../utils/logger";

/** 交付窗口与日历防抖设置，scanIntervalSeconds 仅用于兼容旧客户端。 */
export interface DeliverySettings {
  deliveryWindowDays: number;
  scanIntervalSeconds: number;
  calendarDebounceMinutes: number;
}

export const DELIVERY_WINDOW_MIN_DAYS = 1;
export const DELIVERY_WINDOW_MAX_DAYS = 365;
export const SCAN_INTERVAL_MIN_SECONDS = 10;
export const SCAN_INTERVAL_MAX_SECONDS = 3600;

export const DEFAULT_DELIVERY_SETTINGS: DeliverySettings = {
  deliveryWindowDays: 30,
  scanIntervalSeconds: 60,
  calendarDebounceMinutes: 5,
};

export type DeliverySettingsErrorCode =
  | "invalid_window"
  | "invalid_scan_interval"
  | "invalid_debounce"
  | "read_failed"
  | "write_failed";

/** 可映射为接口返回文案的设置读写错误。 */
export class DeliverySettingsError extends Error {
  constructor(readonly code: DeliverySettingsErrorCode, readonly value?: string) {
    super(code);
    this.name = "DeliverySettingsError";
  }
}

interface DeliverySettingsStore extends DeliverySettings {
  schemaVersion: number;
}

const RECORD_SCHEMA_VERSION = 1;
const FILE_NAME = "delivery-settings.json";

let storageRoot = path.resolve(process.cwd(), "data");

/**
 * 读取当前生效的设置。
 * 文件缺失或字段非法时回退到默认值并对数值做区间收敛，保证生成与扫描永远拿到可用值。
 */
export function readDeliverySettings(): DeliverySettings {
  const filePath = getSettingsFilePath();
  if (!fs.existsSync(filePath)) return { ...DEFAULT_DELIVERY_SETTINGS };
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "")) as unknown;
    if (!isRecord(parsed) || parsed.schemaVersion !== RECORD_SCHEMA_VERSION) {
      throw new Error("invalid delivery settings shape");
    }
    return {
      deliveryWindowDays: clamp(
        toInteger(parsed.deliveryWindowDays, DEFAULT_DELIVERY_SETTINGS.deliveryWindowDays),
        DELIVERY_WINDOW_MIN_DAYS,
        DELIVERY_WINDOW_MAX_DAYS
      ),
      calendarDebounceMinutes: clamp(toInteger(parsed.calendarDebounceMinutes, DEFAULT_DELIVERY_SETTINGS.calendarDebounceMinutes), 1, 1440),
      scanIntervalSeconds: clamp(
        toInteger(parsed.scanIntervalSeconds, DEFAULT_DELIVERY_SETTINGS.scanIntervalSeconds),
        SCAN_INTERVAL_MIN_SECONDS,
        SCAN_INTERVAL_MAX_SECONDS
      ),
    };
  } catch (error) {
    logger.error("读取交付设置失败，使用默认值", { filePath, error: String(error) });
    return { ...DEFAULT_DELIVERY_SETTINGS };
  }
}

/** 局部更新设置；字段级校验失败会抛错，前端可据此提示。 */
export function updateDeliverySettings(rawChanges: unknown): DeliverySettings {
  const input = isRecord(rawChanges) ? rawChanges : {};
  const current = readDeliverySettings();
  const next: DeliverySettings = { ...current };

  if (hasOwn(input, "deliveryWindowDays")) {
    next.deliveryWindowDays = normalizeInteger(
      input.deliveryWindowDays,
      DELIVERY_WINDOW_MIN_DAYS,
      DELIVERY_WINDOW_MAX_DAYS,
      "invalid_window"
    );
  }
  if (hasOwn(input, "calendarDebounceMinutes")) {
    next.calendarDebounceMinutes = normalizeInteger(input.calendarDebounceMinutes, 1, 1440, "invalid_debounce");
  }
  if (hasOwn(input, "scanIntervalSeconds")) {
    next.scanIntervalSeconds = normalizeInteger(
      input.scanIntervalSeconds,
      SCAN_INTERVAL_MIN_SECONDS,
      SCAN_INTERVAL_MAX_SECONDS,
      "invalid_scan_interval"
    );
  }

  saveStore({ schemaVersion: RECORD_SCHEMA_VERSION, ...next });
  if (next.deliveryWindowDays !== current.deliveryWindowDays) notifyDataChange(undefined, "settings");
  if (next.calendarDebounceMinutes !== current.calendarDebounceMinutes) notifyCalendarChange();
  return next;
}

/** 测试专用：把设置文件根目录切换到临时目录。 */
export function setDeliverySettingsRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
}

/** 测试专用：恢复默认设置文件根目录。 */
export function clearDeliverySettingsForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
}

function saveStore(store: DeliverySettingsStore): void {
  const filePath = getSettingsFilePath();
  const directory = path.dirname(filePath);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    logger.error("保存交付设置失败", { filePath, error: String(error) });
    throw new DeliverySettingsError("write_failed");
  }
}

function getSettingsFilePath(): string {
  return path.join(storageRoot, FILE_NAME);
}

function normalizeInteger(
  raw: unknown,
  min: number,
  max: number,
  code: DeliverySettingsErrorCode
): number {
  const value = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new DeliverySettingsError(code, String(raw));
  }
  return value;
}

function toInteger(raw: unknown, fallback: number): number {
  if (raw == null || raw === "") return fallback;
  const value = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  return Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
