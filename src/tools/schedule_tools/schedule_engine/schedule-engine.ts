/**
 * 定时任务引擎
 * 负责 JSON 持久化、旧数据兼容、状态机迁移、跟进筛选和查询过滤。
 */

import fs from "fs";
import path from "path";
import { logger } from "../../../utils/logger";
import type {
  ScheduleAckPolicy,
  ScheduleAcknowledgeAction,
  ScheduleEntry,
  ScheduleEventType,
  ScheduleFollowUp,
  ScheduleQuery,
  ScheduleStatus,
} from "./types";

const DEFAULT_ACK_POLICY: ScheduleAckPolicy = {
  enabled: true,
  retryAfterMinutes: 30,
  maxRetriesPerDay: 3,
  afterLimit: "daily_summary",
};

const TERMINAL_STATUS = new Set<ScheduleStatus>(["done", "cancelled", "expired"]);
let root = path.resolve(process.cwd(), "data");
const store = new Map<string, ScheduleEntry[]>();

function filePath(userId: string): string {
  return path.join(root, userId, "schedules.json");
}

function load(userId: string): ScheduleEntry[] {
  if (store.has(userId)) return store.get(userId)!;
  try {
    const fp = filePath(userId);
    if (!fs.existsSync(fp)) {
      const entries: ScheduleEntry[] = [];
      store.set(userId, entries);
      return entries;
    }
    const data = JSON.parse(fs.readFileSync(fp, "utf-8"));
    const entries = Array.isArray(data) ? data.map((entry) => normalizeEntry(entry, nowLocal(), false)) : [];
    store.set(userId, entries);
    return entries;
  } catch (err) {
    logger.warn("加载定时任务失败", { userId, error: String(err) });
    store.set(userId, []);
    return [];
  }
}

function save(userId: string): void {
  const entries = store.get(userId);
  if (!entries) return;
  try {
    const fp = filePath(userId);
    const dir = path.dirname(fp);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(entries, null, 2), "utf-8");
  } catch (err) {
    logger.error("保存定时任务失败", { userId, error: String(err) });
  }
}

export function addSchedule(userId: string, entry: ScheduleEntry): boolean {
  const entries = load(userId);
  if (entries.find((e) => e.id === entry.id)) return false;
  entries.push(normalizeEntry(entry, entry.createdAt || nowLocal(), false));
  appendHistory(entries.at(-1)!, "created", entry.createdAt || nowLocal());
  save(userId);
  return true;
}

export function removeSchedule(userId: string, id: string): boolean {
  const entries = load(userId);
  const idx = entries.findIndex((e) => e.id === id);
  if (idx < 0) return false;
  entries.splice(idx, 1);
  save(userId);
  return true;
}

export function updateSchedule(userId: string, id: string, changes: Partial<ScheduleEntry>): boolean {
  const entries = load(userId);
  const entry = entries.find((e) => e.id === id);
  if (!entry) return false;

  const status = changes.status;
  const action = statusToAction(status);
  const patch = { ...changes };
  delete patch.status;
  Object.assign(entry, patch);

  if (action) {
    applyAction(entry, action, nowLocal(), changes);
  } else {
    normalizeExistingEntry(entry, nowLocal(), false);
  }

  save(userId);
  return true;
}

export function acknowledgeSchedule(
  userId: string,
  id: string,
  action: ScheduleAcknowledgeAction,
  at = nowLocal(),
  changes: Partial<ScheduleEntry> = {}
): boolean {
  const entries = load(userId);
  const entry = entries.find((e) => e.id === id);
  if (!entry) return false;
  Object.assign(entry, changes);
  applyAction(entry, action, at, changes);
  save(userId);
  return true;
}

export function getSchedule(userId: string, id: string): ScheduleEntry | undefined {
  return load(userId).find((e) => e.id === id);
}

export function listSchedules(userId: string): ScheduleEntry[] {
  return [...load(userId)];
}

export function querySchedules(userId: string, query: ScheduleQuery = {}, now = nowLocal()): ScheduleEntry[] {
  const scope = query.scope || "active";
  const keyword = query.keyword?.trim().toLowerCase();
  return load(userId).filter((entry) => {
    normalizeExistingEntry(entry, now, false);
    if (query.status && entry.status !== query.status) return false;
    if (!matchesScope(entry, scope, now)) return false;
    if (keyword && !`${entry.id} ${entry.entryTitle} ${entry.message || ""}`.toLowerCase().includes(keyword)) return false;
    return true;
  });
}

export function getDueSchedules(userId: string, now = nowLocal()): ScheduleEntry[] {
  return load(userId).filter((entry) => {
    normalizeExistingEntry(entry, now, false);
    if (entry.id === "system_proactive") return isDue(entry, now, ["pending", "snoozed"]);
    if (!isActive(entry, now)) return false;
    return isDue(entry, now, ["pending", "snoozed"]);
  });
}

export function getFollowUpSchedules(userId: string, now = nowLocal()): ScheduleEntry[] {
  return load(userId).filter((entry) => {
    normalizeExistingEntry(entry, now, false);
    if (entry.id === "system_proactive") return false;
    if (!isActive(entry, now)) return false;
    if (entry.status !== "fired") return false;
    if (!entry.followUp?.awaitingReply) return false;
    const policy = entry.ackPolicy || DEFAULT_ACK_POLICY;
    if (!policy.enabled) return false;
    if (entry.followUp.retryCountToday >= policy.maxRetriesPerDay) return false;
    if (policy.maxTotalRetries !== undefined && entry.followUp.totalRetryCount >= policy.maxTotalRetries) return false;
    const lastPromptAt = entry.followUp.lastPromptAt || entry.followUp.firedAt || entry.lastFiredAt;
    if (!lastPromptAt) return false;
    return minutesBetween(lastPromptAt, now) >= policy.retryAfterMinutes;
  });
}

export function normalizeScheduleStore(userId: string, now = nowLocal()): { changed: boolean; repaired: string[] } {
  const entries = load(userId);
  const repaired: string[] = [];
  let changed = false;
  for (const entry of entries) {
    const before = JSON.stringify(entry);
    normalizeExistingEntry(entry, now, true);
    if (before !== JSON.stringify(entry)) {
      changed = true;
      repaired.push(entry.id);
    }
  }
  if (changed) save(userId);
  return { changed, repaired };
}

export function getDueRecurring(userId: string): ScheduleEntry[] {
  return getDueSchedules(userId).filter((entry) => entry.type === "recurring" && !!entry.repeatRule);
}

export function getDueOnce(userId: string): ScheduleEntry[] {
  return getDueSchedules(userId).filter((entry) => entry.type === "once");
}

export function getStaleRepeats(userId: string): ScheduleEntry[] {
  return getFollowUpSchedules(userId).filter((entry) => entry.type === "recurring" && !!entry.repeatRule);
}

export function markFired(userId: string, id: string): boolean {
  return acknowledgeSchedule(userId, id, "fired");
}

export function reschedule(userId: string, id: string, nextTriggerAt: string): boolean {
  return acknowledgeSchedule(userId, id, "snoozed", nowLocal(), { triggerAt: nextTriggerAt, status: "pending" });
}

export function setEnabled(userId: string, id: string, enabled: boolean): boolean {
  return updateSchedule(userId, id, { enabled });
}

export function setMuted(userId: string, id: string, mutedUntil: string): boolean {
  return updateSchedule(userId, id, { mutedUntil });
}

export function setScheduleRootForTest(nextRoot: string): void {
  root = nextRoot;
}

export function clearScheduleStoreForTest(): void {
  store.clear();
}

export function calcNextRepeat(rule: string, currentAt: string): string | null {
  const current = parseLocal(currentAt);
  if (!current) return null;

  const daily = rule.match(/^daily:(\d{1,2}):(\d{2})$/);
  if (daily) {
    const next = new Date(current);
    next.setDate(next.getDate() + 1);
    next.setHours(parseInt(daily[1], 10), parseInt(daily[2], 10), 0, 0);
    return formatTime(next);
  }

  const weekly = rule.match(/^weekly:([0-6]):(\d{1,2}):(\d{2})$/);
  if (weekly) {
    const targetDay = parseInt(weekly[1], 10);
    const next = new Date(current);
    next.setDate(next.getDate() + 1);
    while (next.getDay() !== targetDay) next.setDate(next.getDate() + 1);
    next.setHours(parseInt(weekly[2], 10), parseInt(weekly[3], 10), 0, 0);
    return formatTime(next);
  }

  return null;
}

function applyAction(entry: ScheduleEntry, action: ScheduleAcknowledgeAction, at: string, changes: Partial<ScheduleEntry>): void {
  normalizeExistingEntry(entry, at, false);
  if (action === "fired") {
    entry.status = "fired";
    entry.lastFiredAt = at;
    entry.followUp = {
      firedAt: at,
      lastPromptAt: at,
      retryCountToday: 0,
      totalRetryCount: entry.followUp?.totalRetryCount || 0,
      awaitingReply: true,
    };
    appendHistory(entry, "fired", at);
    return;
  }

  if (action === "followed_up") {
    entry.status = "fired";
    entry.followUp = nextFollowUp(entry.followUp, at);
    appendHistory(entry, "followed_up", at);
    return;
  }

  if (action === "snoozed") {
    entry.status = changes.status === "pending" ? "pending" : "snoozed";
    entry.lastFiredAt = undefined;
    entry.followUp = emptyFollowUp(false);
    appendHistory(entry, entry.status === "pending" ? "rescheduled" : "snoozed", at);
    return;
  }

  if (action === "done") {
    entry.completedAt = at;
    entry.followUp = emptyFollowUp(false);
    appendHistory(entry, "completed", at);
    const next = entry.type === "recurring" && entry.repeatRule ? calcNextRepeat(entry.repeatRule, entry.triggerAt) : null;
    if (next) {
      entry.status = "pending";
      entry.triggerAt = next;
      entry.lastFiredAt = undefined;
      appendHistory(entry, "rescheduled", at, next);
    } else {
      entry.status = "done";
    }
    return;
  }

  if (action === "cancelled") {
    entry.status = "cancelled";
    entry.cancelledAt = at;
    entry.followUp = emptyFollowUp(false);
    appendHistory(entry, "cancelled", at);
    return;
  }

  entry.status = "expired";
  entry.expiredAt = at;
  entry.followUp = emptyFollowUp(false);
  appendHistory(entry, "expired", at);
}

function normalizeEntry(raw: unknown, now: string, repair: boolean): ScheduleEntry {
  const entry = raw as ScheduleEntry;
  normalizeExistingEntry(entry, now, repair);
  return entry;
}

function normalizeExistingEntry(entry: ScheduleEntry, now: string, repair: boolean): void {
  if (!entry.status) {
    entry.status = entry.enabled ? legacyStatus(entry) : "pending";
  }
  entry.ackPolicy = normalizeAckPolicy(entry.ackPolicy);
  entry.followUp = normalizeFollowUp(entry);
  entry.history = Array.isArray(entry.history) ? entry.history : [];

  if (entry.mutedUntil && entry.mutedUntil.slice(0, 16) <= now) {
    delete entry.mutedUntil;
  }

  if (repair && entry.type === "once" && entry.lastFiredAt && entry.triggerAt.slice(0, 16) > now) {
    entry.status = "pending";
    entry.lastFiredAt = undefined;
    entry.followUp = emptyFollowUp(false);
    appendHistory(entry, "auto_repaired", now, "清理未来一次任务的已触发标记");
  }
}

function legacyStatus(entry: ScheduleEntry): ScheduleStatus {
  if (entry.type === "once" && entry.lastFiredAt) return "fired";
  return "pending";
}

function normalizeAckPolicy(policy: ScheduleAckPolicy | undefined): ScheduleAckPolicy {
  return {
    ...DEFAULT_ACK_POLICY,
    ...(policy || {}),
  };
}

function normalizeFollowUp(entry: ScheduleEntry): ScheduleFollowUp {
  if (entry.followUp) {
    return {
      firedAt: entry.followUp.firedAt,
      lastPromptAt: entry.followUp.lastPromptAt,
      retryCountToday: entry.followUp.retryCountToday || 0,
      totalRetryCount: entry.followUp.totalRetryCount || 0,
      awaitingReply: Boolean(entry.followUp.awaitingReply),
    };
  }
  return emptyFollowUp(entry.status === "fired");
}

function emptyFollowUp(awaitingReply: boolean): ScheduleFollowUp {
  return {
    retryCountToday: 0,
    totalRetryCount: 0,
    awaitingReply,
  };
}

function nextFollowUp(current: ScheduleFollowUp | undefined, at: string): ScheduleFollowUp {
  const followUp = current || emptyFollowUp(true);
  const sameDay = (followUp.lastPromptAt || followUp.firedAt || "").slice(0, 10) === at.slice(0, 10);
  return {
    firedAt: followUp.firedAt,
    lastPromptAt: at,
    retryCountToday: sameDay ? followUp.retryCountToday + 1 : 1,
    totalRetryCount: followUp.totalRetryCount + 1,
    awaitingReply: true,
  };
}

function matchesScope(entry: ScheduleEntry, scope: NonNullable<ScheduleQuery["scope"]>, now: string): boolean {
  if (scope !== "all" && TERMINAL_STATUS.has(entry.status || "pending")) return false;
  if (scope === "all") return true;
  if (scope === "active") return !TERMINAL_STATUS.has(entry.status || "pending");
  if (scope === "awaiting_reply") return entry.status === "fired" && Boolean(entry.followUp?.awaitingReply);
  if (scope === "overdue") return !TERMINAL_STATUS.has(entry.status || "pending") && entry.triggerAt.slice(0, 16) < now;
  if (scope === "today") return entry.triggerAt.slice(0, 10) === now.slice(0, 10);
  return entry.triggerAt.slice(0, 10) === addDays(now, 1).slice(0, 10);
}

function isActive(entry: ScheduleEntry, now: string): boolean {
  if (!entry.enabled) return false;
  if (TERMINAL_STATUS.has(entry.status || "pending")) return false;
  if (entry.mutedUntil && entry.mutedUntil.slice(0, 16) > now) return false;
  return true;
}

function isDue(entry: ScheduleEntry, now: string, statuses: ScheduleStatus[]): boolean {
  return statuses.includes(entry.status || "pending") && entry.triggerAt.slice(0, 16) <= now;
}

function statusToAction(status: ScheduleStatus | undefined): ScheduleAcknowledgeAction | null {
  if (!status) return null;
  if (status === "pending") return "snoozed";
  if (status === "fired") return "fired";
  if (status === "snoozed") return "snoozed";
  if (status === "done") return "done";
  if (status === "cancelled") return "cancelled";
  return "expired";
}

function appendHistory(entry: ScheduleEntry, type: ScheduleEventType, at: string, note?: string): void {
  entry.history = Array.isArray(entry.history) ? entry.history : [];
  entry.history.push(note ? { type, at, note } : { type, at });
}

function minutesBetween(from: string, to: string): number {
  const fromDate = parseLocal(from);
  const toDate = parseLocal(to);
  if (!fromDate || !toDate) return 0;
  return Math.floor((toDate.getTime() - fromDate.getTime()) / 60_000);
}

function addDays(value: string, days: number): string {
  const date = parseLocal(value);
  if (!date) return value;
  date.setDate(date.getDate() + days);
  return formatTime(date);
}

function parseLocal(value: string): Date | null {
  const match = value.slice(0, 16).match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
  if (!match) return null;
  return new Date(
    parseInt(match[1], 10),
    parseInt(match[2], 10) - 1,
    parseInt(match[3], 10),
    parseInt(match[4], 10),
    parseInt(match[5], 10),
    0,
    0
  );
}

function nowLocal(): string {
  return formatTime(new Date());
}

function formatTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
