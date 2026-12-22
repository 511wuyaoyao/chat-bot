/**
 * 将小米运动健康镜像中的睡眠和正式运动观测幂等写入 Record。
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HEALTH_EVENT_MESSAGES } from "../../messages";
import { upsertDeviceRecords } from "../schedule_tools/output";
import type { DeviceRecordInput } from "../schedule_tools/output";
import { msToProjectTime } from "./timeline";

interface DeviceRow { family: string; key: string; ts: number; value: string }

function object(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function epochMs(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number < 10_000_000_000 ? number * 1000 : number : null;
}

export function candidate(row: DeviceRow): DeviceRecordInput | null {
  const value = object(row.value);
  const sleep = row.family === "fitness" && row.key === "sleep";
  const startMs = sleep
    ? epochMs(value.bedtime ?? value.start_time)
    : epochMs(value.start_time) ?? row.ts * 1000;
  const duration = typeof value.duration === "number" ? value.duration : Number(value.duration);
  const endMs = sleep
    ? epochMs(value.device_wake_up_time ?? value.wake_up_time ?? value.end_time)
    : epochMs(value.end_time) ?? (Number.isFinite(duration) && duration > 0 && startMs
      ? startMs + duration * 1000 : null);
  if (!startMs || !endMs || endMs <= startMs) return null;
  const startAt = msToProjectTime(startMs);
  const endAt = msToProjectTime(endMs);
  if (endAt <= startAt) return null;
  return {
    activity: sleep ? HEALTH_EVENT_MESSAGES.deviceSleepActivity
      : HEALTH_EVENT_MESSAGES.deviceWorkoutNames[row.key] ?? HEALTH_EVENT_MESSAGES.deviceWorkoutActivity,
    category: sleep ? "sleep" : "exercise",
    occurredOn: startAt.slice(0, 10),
    startAt,
    endAt,
    timeAccuracy: "approximate",
    evidence: sleep ? HEALTH_EVENT_MESSAGES.deviceSleepEvidence(startAt, endAt)
      : HEALTH_EVENT_MESSAGES.deviceWorkoutEvidence(startAt, endAt),
    sourceRef: `mihealth:${row.family}:${row.key}:${row.ts}`,
  };
}

export function materializeMiHealthRecords(userId: string, dataRoot = path.resolve(process.cwd(), "data")):
  { created: number; updated: number } {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new Error("invalid user id");
  const dbPath = path.join(dataRoot, userId, "health", "mihealth", "mihealth.db");
  if (!fs.existsSync(dbPath)) throw new Error("mihealth database missing");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db.prepare(
      "SELECT family, key, ts, value FROM dedup WHERE (family='fitness' AND key='sleep') OR family='sport' ORDER BY ts"
    ).all() as unknown as DeviceRow[];
    const inputs = rows.map(candidate).filter((item): item is DeviceRecordInput => item !== null);
    return upsertDeviceRecords(userId, inputs);
  } finally {
    db.close();
  }
}
