/**
 * 从本地 mihealth-api SQLite 镜像只读提取睡眠、运动和活动观测。
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { logger } from "../../utils/output";
import { HEALTH_EVENT_MESSAGES } from "../../messages";
import { msToProjectTime } from "./timeline";
import type { QueryRange } from "./timeline";

export interface HealthObservation {
  type: "sleep" | "workout" | "steps_window" | "stand_hour";
  start: string;
  end: string;
  source: "mi_fitness";
  evidence: Record<string, string | number | boolean>;
}

export interface HealthTimeline {
  status: "ready" | "unconfigured" | "unavailable";
  observations: HealthObservation[];
  syncedAt?: string;
  availableTypes: string[];
  note?: string;
}

interface RawRow { ts: number; key: string; value: string }
const MAX_ROWS = 20_000;

function asObject(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function number(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function epochMs(value: unknown): number | null {
  const parsed = number(value);
  if (parsed === null || parsed <= 0) return null;
  return parsed < 10_000_000_000 ? parsed * 1000 : parsed;
}

function readRows(db: DatabaseSync, family: string, key: string | null, startMs: number, endMs: number): RawRow[] {
  const statement = key
    ? db.prepare("SELECT ts, key, value FROM dedup WHERE family=? AND key=? AND ts>=? AND ts<? ORDER BY ts LIMIT ?")
    : db.prepare("SELECT ts, key, value FROM dedup WHERE family=? AND ts>=? AND ts<? ORDER BY ts LIMIT ?");
  const args = key
    ? [family, key, Math.floor(startMs / 1000), Math.ceil(endMs / 1000), MAX_ROWS]
    : [family, Math.floor(startMs / 1000), Math.ceil(endMs / 1000), MAX_ROWS];
  return statement.all(...args) as unknown as RawRow[];
}

function overlaps(startMs: number, endMs: number, range: QueryRange): boolean {
  return startMs < range.endMs && endMs > range.startMs;
}

function addSleep(rows: RawRow[], range: QueryRange, result: HealthObservation[]): void {
  for (const row of rows) {
    const value = asObject(row.value);
    const start = epochMs(value.bedtime ?? value.start_time);
    const end = epochMs(value.device_wake_up_time ?? value.wake_up_time ?? value.end_time);
    if (start === null || end === null || end <= start || !overlaps(start, end, range)) continue;
    const evidence: HealthObservation["evidence"] = {};
    for (const [source, target] of [
      ["sleep_deep_duration", "deepMinutes"], ["sleep_light_duration", "lightMinutes"],
      ["sleep_rem_duration", "remMinutes"], ["sleep_score", "score"],
    ]) {
      const found = number(value[source]);
      if (found !== null) evidence[target] = found;
    }
    result.push({ type: "sleep", start: msToProjectTime(start), end: msToProjectTime(end), source: "mi_fitness", evidence });
  }
}

function addWorkouts(rows: RawRow[], range: QueryRange, result: HealthObservation[]): void {
  for (const row of rows) {
    const value = asObject(row.value);
    const start = epochMs(value.start_time) ?? row.ts * 1000;
    const duration = number(value.duration);
    const end = epochMs(value.end_time) ?? (duration !== null ? start + duration * 1000 : null);
    if (end === null || end <= start || !overlaps(start, end, range)) continue;
    const evidence: HealthObservation["evidence"] = { activityType: row.key };
    for (const [source, target] of [
      ["duration", "durationSeconds"], ["distance", "distanceMeters"],
      ["calories", "caloriesKcal"], ["avg_hrm", "averageHeartRate"],
      ["max_hrm", "maxHeartRate"], ["steps", "steps"],
    ]) {
      const found = number(value[source]);
      if (found !== null) evidence[target] = found;
    }
    result.push({ type: "workout", start: msToProjectTime(start), end: msToProjectTime(end), source: "mi_fitness", evidence });
  }
}

function addSteps(rows: RawRow[], range: QueryRange, result: HealthObservation[]): void {
  const buckets = new Map<number, { steps: number; samples: number }>();
  const bucketMs = 30 * 60_000;
  for (const row of rows) {
    const time = row.ts * 1000;
    if (time < range.startMs || time >= range.endMs) continue;
    const steps = number(asObject(row.value).steps);
    if (steps === null || steps < 0) continue;
    const bucketStart = Math.floor(time / bucketMs) * bucketMs;
    const bucket = buckets.get(bucketStart) ?? { steps: 0, samples: 0 };
    bucket.steps += steps;
    bucket.samples += 1;
    buckets.set(bucketStart, bucket);
  }
  for (const [start, data] of [...buckets].sort((a, b) => a[0] - b[0])) {
    result.push({
      type: "steps_window",
      start: msToProjectTime(start),
      end: msToProjectTime(start + bucketMs),
      source: "mi_fitness",
      evidence: { steps: data.steps, sampleCount: data.samples },
    });
  }
}

function addStand(rows: RawRow[], range: QueryRange, result: HealthObservation[]): void {
  for (const row of rows) {
    const value = asObject(row.value);
    const flag = number(value.stand ?? value.is_active);
    const start = epochMs(value.start_time) ?? row.ts * 1000;
    const end = epochMs(value.end_time) ?? start + 3_600_000;
    if (end <= start || !overlaps(start, end, range)) continue;
    result.push({ type: "stand_hour", start: msToProjectTime(start), end: msToProjectTime(end),
      source: "mi_fitness", evidence: { goalMet: flag === null ? true : flag > 0 } });
  }
}

/** 健康库位置由 personId 固定推导；不会向模型返回凭据、路径或原始数据库内容。 */
export function readHealthTimeline(userId: string, range: QueryRange, dataRoot = path.resolve(process.cwd(), "data")): HealthTimeline {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) {
    return { status: "unavailable", observations: [], availableTypes: [], note: HEALTH_EVENT_MESSAGES.healthUnavailable };
  }
  const dbPath = path.resolve(dataRoot, userId, "health", "mihealth", "mihealth.db");
  if (!fs.existsSync(dbPath)) {
    return { status: "unconfigured", observations: [], availableTypes: [], note: HEALTH_EVENT_MESSAGES.healthUnconfigured };
  }
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const observations: HealthObservation[] = [];
    const sleep = readRows(db, "fitness", "sleep", range.startMs - 2 * 86_400_000, range.endMs + 86_400_000);
    const workouts = readRows(db, "sport", null, range.startMs - 86_400_000, range.endMs + 86_400_000);
    const steps = readRows(db, "fitness", "steps", range.startMs, range.endMs);
    const stand = readRows(db, "fitness", "valid_stand", range.startMs - 3_600_000, range.endMs);
    addSleep(sleep, range, observations);
    addWorkouts(workouts, range, observations);
    addSteps(steps, range, observations);
    addStand(stand, range, observations);
    const availableTypes = [...new Set(observations.map((item) => item.type))];
    const sync = db.prepare("SELECT MAX(updated_at) AS updated_at FROM sync_state").get() as { updated_at?: number } | undefined;
    return {
      status: "ready",
      observations: observations.sort((a, b) => a.start.localeCompare(b.start) || a.type.localeCompare(b.type)),
      availableTypes,
      ...(sync?.updated_at ? { syncedAt: new Date(sync.updated_at).toISOString() } : {}),
    };
  } catch (error) {
    logger.warn(`mihealth 本地数据读取失败：${error instanceof Error ? error.message : String(error)}`);
    return { status: "unavailable", observations: [], availableTypes: [], note: HEALTH_EVENT_MESSAGES.healthUnavailable };
  } finally {
    db?.close();
  }
}
