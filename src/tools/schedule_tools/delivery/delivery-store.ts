/**
 * 终极提醒 Delivery 的 JSON 存储与状态机。
 * 负责 pending/history 的原子读写、按 scheduledAt 维护有序不变量、范围查询、状态迁移与按月归档。
 */

import { randomUUID } from "node:crypto";
import { notifyCalendarChange } from "./calendar-notifications";
import { notifyDataChange } from "../../../utils/output";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../../../utils/logger";
import { nowLocal } from "../../../utils/time-utils";
import type { ScheduleOwnerType } from "../types";
import type {
  ReminderDelivery,
  ReminderDeliveryStatus,
  ReminderDeliveryStore,
  ReminderDeliveryType,
} from "./types";

export type DeliveryStoreErrorCode =
  | "invalid_user_id"
  | "invalid_range"
  | "invalid_delivery_id"
  | "invalid_owner_type"
  | "invalid_owner_id"
  | "invalid_reminder_id"
  | "invalid_occurrence_id"
  | "invalid_scheduled_at"
  | "invalid_delivery_type"
  | "invalid_status"
  | "invalid_transition"
  | "delivery_not_found"
  | "delivery_already_finished"
  | "read_failed"
  | "write_failed";

/** 可映射为工具或接口返回文案的 Delivery 存储错误。 */
export class DeliveryStoreError extends Error {
  constructor(readonly code: DeliveryStoreErrorCode, readonly value?: string) {
    super(code);
    this.name = "DeliveryStoreError";
  }
}

/** 允许写入 scheduledAt 的两种格式：全天日期，或本地日期时间。 */
const SCHEDULED_AT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/;
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const RECORD_SCHEMA_VERSION = 1;

const OWNER_TYPES = new Set<ScheduleOwnerType>(["event", "task"]);
const DELIVERY_TYPES = new Set<ReminderDeliveryType>(["终极提醒", "普通提醒"]);
const DELIVERY_STATUSES = new Set<ReminderDeliveryStatus>(["未提交", "已提交", "已完成", "未完成", "已取消", "已跳过"]);
const TERMINAL_STATUSES = new Set<ReminderDeliveryStatus>(["已完成", "未完成", "已取消", "已跳过"]);

export interface DeliveryCreateInput {
  ownerType: ScheduleOwnerType;
  ownerId: string;
  reminderId: string;
  occurrenceId: string;
  scheduledAt: string;
  deliveryType: ReminderDeliveryType;
}

export interface DeliveryListFilter {
  ownerType?: ScheduleOwnerType;
  ownerId?: string;
  deliveryType?: ReminderDeliveryType;
  status?: ReminderDeliveryStatus;
}

let storageRoot = path.resolve(process.cwd(), "data");

/**
 * 幂等批量创建 Delivery。
 * 去重范围同时覆盖 pending 与该条 scheduledAt 所属月份的 history，保证已归档记录不会被重新生成。
 * 只写入 pending，状态固定为「未提交」。
 */
export function createDeliveries(
  userId: string,
  rawInputs: unknown[],
  createdAt = nowLocal()
): ReminderDelivery[] {
  if (!Array.isArray(rawInputs) || rawInputs.length === 0) return [];
  const inputs = rawInputs.map((raw) => normalizeCreateInput(raw));
  const store = loadPendingStore(userId);

  const pendingIds = new Set(store.deliveries.map((delivery) => delivery.id));
  const historyIds = loadHistoryIdsForMonths(
    userId,
    uniqueMonths(inputs.map((input) => input.scheduledAt.slice(0, 7)))
  );

  const created: ReminderDelivery[] = [];
  for (const input of inputs) {
    const id = buildDeliveryId(input.occurrenceId);
    if (pendingIds.has(id) || historyIds.has(id)) continue;
    pendingIds.add(id);
    created.push({
      id,
      reminderId: input.reminderId,
      ownerType: input.ownerType,
      ownerId: input.ownerId,
      occurrenceId: input.occurrenceId,
      scheduledAt: input.scheduledAt,
      deliveryType: input.deliveryType,
      status: "未提交",
      createdAt,
      updatedAt: createdAt,
    });
  }

  if (created.length === 0) return [];
  const merged = [...store.deliveries];
  for (const delivery of created) insertSorted(merged, delivery);
  savePendingStore(userId, { schemaVersion: RECORD_SCHEMA_VERSION, deliveries: merged });
  return created;
}

/**
 * 范围查询：按 scheduledAt 的日期部分取包含边界内的 Delivery。
 * pending 与范围内各月份的 history 文件都参与，同一 id 以已归档记录为准（防「先写 history 再写 pending」中途崩溃产生的双份）。
 */
export function getDeliveries(
  userId: string,
  rangeStart: string,
  rangeEnd: string,
  options: { deliveryType?: ReminderDeliveryType } = {}
): ReminderDelivery[] {
  const { startKey, endKey } = normalizeRange(rangeStart, rangeEnd);
  const merged = new Map<string, ReminderDelivery>();
  for (const delivery of sliceByRange(loadPendingStore(userId).deliveries, startKey, endKey)) {
    merged.set(delivery.id, delivery);
  }
  for (const monthKey of monthKeysBetween(startKey, endKey)) {
    for (const delivery of sliceByRange(loadHistoryStore(userId, monthKey), startKey, endKey)) {
      merged.set(delivery.id, delivery);
    }
  }

  const result = [...merged.values()];
  result.sort(compareDeliveries);
  if (options.deliveryType) {
    return result.filter((delivery) => delivery.deliveryType === options.deliveryType);
  }
  return result;
}

/** 查询原计划范围，同时补入从其他归档月份校准至当前范围的已完成日程与任务。 */
export function getDisplayDeliveries(userId: string, start: string, end: string): ReminderDelivery[] {
  const result = getUltimateDeliveries(userId, start, end);
  const dir = getHistoryDir(userId);
  if (!fs.existsSync(dir)) return result;
  for (const file of fs.readdirSync(dir)) {
    if (!/^\d{4}-\d{2}\.json$/.test(file)) continue;
    // 查询范围完整覆盖的月份已由计划时间查询读入，无需重复解析。
    const month = file.slice(0, 7);
    if (month > start.slice(0, 7) && month < end.slice(0, 7)) continue;
    for (const item of loadHistoryStore(userId, month)) {
      if (item.deliveryType !== "终极提醒" || item.status !== "已完成" || !item.actualAt) continue;
      const plan = item.scheduledAt.slice(0, 10);
      const actual = item.actualAt.slice(0, 10);
      if ((plan < start || plan > end) && actual >= start && actual <= end) result.push(item);
    }
  }
  return result;
}

/** 终极提醒的范围查询入口：只返回 deliveryType = 终极提醒 的记录。 */
export function getUltimateDeliveries(
  userId: string,
  rangeStart: string,
  rangeEnd: string
): ReminderDelivery[] {
  return getDeliveries(userId, rangeStart, rangeEnd, { deliveryType: "终极提醒" });
}

/** 读取 pending 中的 Delivery，可按宿主、类型和状态过滤。 */
export function listPendingDeliveries(
  userId: string,
  filter: DeliveryListFilter = {}
): ReminderDelivery[] {
  const store = loadPendingStore(userId);
  return store.deliveries.filter((delivery) => {
    if (filter.ownerType && delivery.ownerType !== filter.ownerType) return false;
    if (filter.ownerId && delivery.ownerId !== filter.ownerId) return false;
    if (filter.deliveryType && delivery.deliveryType !== filter.deliveryType) return false;
    if (filter.status && delivery.status !== filter.status) return false;
    return true;
  });
}

/**
 * 状态迁移入口。
 * 允许：未提交 → 已提交；已提交 → 已完成；未提交/已提交 → 已取消。终态不可再迁移。
 * 迁移到终态时先写入对应月份的 history，再从 pending 移除。
 */
export function updateDeliveryStatus(
  userId: string,
  deliveryId: string,
  nextStatus: ReminderDeliveryStatus,
  at = nowLocal()
): ReminderDelivery {
  const id = normalizeDeliveryId(deliveryId);
  const target = normalizeStatus(nextStatus);
  const store = loadPendingStore(userId);
  const index = store.deliveries.findIndex((delivery) => delivery.id === id);
  if (index < 0) {
    if (findInHistory(userId, id)) throw new DeliveryStoreError("delivery_already_finished", id);
    throw new DeliveryStoreError("delivery_not_found", id);
  }

  const updated = applyTransition(store.deliveries[index], target, at);
  const nextDeliveries = [...store.deliveries];
  nextDeliveries.splice(index, 1);
  if (TERMINAL_STATUSES.has(target)) archiveDelivery(userId, updated);
  else nextDeliveries.splice(index, 0, updated);
  savePendingStore(userId, { schemaVersion: RECORD_SCHEMA_VERSION, deliveries: nextDeliveries });
  return updated;
}

/** 日历弹窗切换终极提醒的完成状态；撤销时回到首次完成前的提交状态。 */
export function setUltimateDeliveryCompletion(
  userId: string,
  deliveryId: string,
  completed: boolean,
  at = nowLocal(),
  actual?: { actualAt: string; timeAccuracy: "inferred" | "exact" }
): ReminderDelivery {
  const id = normalizeDeliveryId(deliveryId);
  const pending = loadPendingStore(userId);
  const pendingIndex = pending.deliveries.findIndex((delivery) => delivery.id === id);
  if (completed) {
    if (pendingIndex < 0) {
      const historyEntry = findHistoryEntry(userId, id);
      if (historyEntry?.deliveries[historyEntry.index].status === "未完成") {
        const previous = historyEntry.deliveries[historyEntry.index];
        if (actual) validateActualTime(previous, actual.actualAt, at);
        const updated: ReminderDelivery = { ...previous, ...actual, status: "已完成", completedAt: at, updatedAt: at };
        delete updated.incompleteAt;
        historyEntry.deliveries[historyEntry.index] = updated;
        saveHistoryStore(userId, historyEntry.monthKey, historyEntry.deliveries);
        return updated;
      }
      if (historyEntry) throw new DeliveryStoreError("delivery_already_finished", id);
      throw new DeliveryStoreError("delivery_not_found", id);
    }
    const current = pending.deliveries[pendingIndex];
    if (current.deliveryType !== "终极提醒") throw new DeliveryStoreError("invalid_transition");
    if (actual) validateActualTime(current, actual.actualAt, at);
    const updated: ReminderDelivery = { ...current, ...actual, status: "已完成", completedAt: at, updatedAt: at };
    archiveDelivery(userId, updated);
    pending.deliveries.splice(pendingIndex, 1);
    savePendingStore(userId, pending);
    return updated;
  }

  const historyEntry = findHistoryEntry(userId, id);
  if (!historyEntry) {
    if (pendingIndex >= 0) throw new DeliveryStoreError("invalid_transition");
    throw new DeliveryStoreError("delivery_not_found", id);
  }
  const { monthKey, index, deliveries } = historyEntry;
  const current = deliveries[index];
  if (current.deliveryType !== "终极提醒" || current.status !== "已完成") {
    throw new DeliveryStoreError("invalid_transition");
  }
  const restored: ReminderDelivery = {
    ...current,
    status: current.submittedAt ? "已提交" : "未提交",
    updatedAt: at,
  };
  delete restored.completedAt;
  delete restored.actualAt;
  delete restored.timeAccuracy;
  if (pendingIndex >= 0) pending.deliveries.splice(pendingIndex, 1);
  insertSorted(pending.deliveries, restored);
  // 先写 pending，再移除 history：中途失败时可由历史记录覆盖，避免数据丢失。
  savePendingStore(userId, pending);
  deliveries.splice(index, 1);
  saveHistoryStore(userId, monthKey, deliveries);
  return restored;
}

/** 周期实例明确未完成；保留结果并终结本次，已完成实例可改判。 */
export function markUltimateDeliveryIncomplete(userId: string, deliveryId: string, at = nowLocal()): ReminderDelivery {
  const id = normalizeDeliveryId(deliveryId);
  const pending = loadPendingStore(userId);
  const pendingIndex = pending.deliveries.findIndex(item => item.id === id);
  const historyEntry = pendingIndex < 0 ? findHistoryEntry(userId, id) : undefined;
  const current = pendingIndex >= 0 ? pending.deliveries[pendingIndex] : historyEntry?.deliveries[historyEntry.index];
  if (!current) throw new DeliveryStoreError("delivery_not_found", id);
  if (current.deliveryType !== "终极提醒" || !["未提交", "已提交", "已完成"].includes(current.status)) {
    throw new DeliveryStoreError("invalid_transition");
  }
  const updated: ReminderDelivery = { ...current, status: "未完成", incompleteAt: at, updatedAt: at };
  delete updated.completedAt;
  delete updated.actualAt;
  delete updated.timeAccuracy;
  if (historyEntry) {
    historyEntry.deliveries[historyEntry.index] = updated;
    saveHistoryStore(userId, historyEntry.monthKey, historyEntry.deliveries);
  } else {
    archiveDelivery(userId, updated);
    pending.deliveries.splice(pendingIndex, 1);
    savePendingStore(userId, pending);
  }
  return updated;
}

function validateActualTime(item: ReminderDelivery, actualAt: string, now: string) {
  if (item.scheduledAt.length !== 16 || actualAt.length !== 16
    || !isScheduledAt(actualAt) || actualAt > now) throw new DeliveryStoreError("invalid_transition");
}

/** 仅校准已完成的定时日程或任务，仍按原计划月份归档。 */
export function correctActualTime(userId: string, id: string, actualAt: string,
  timeAccuracy: "inferred" | "exact", now = nowLocal()) {
  const entry = findHistoryEntry(userId, id);
  if (!entry) throw new DeliveryStoreError("delivery_not_found");
  const item = entry.deliveries[entry.index];
  if (item.deliveryType !== "终极提醒" || item.status !== "已完成"
    || (item.timeAccuracy === "exact" && timeAccuracy === "inferred")) throw new DeliveryStoreError("invalid_transition");
  validateActualTime(item, actualAt, now);
  const updated = { ...item, actualAt, timeAccuracy, updatedAt: now };
  entry.deliveries[entry.index] = updated;
  saveHistoryStore(userId, entry.monthKey, entry.deliveries);
  return updated;
}

/** 从待办或历史定位单条交付，允许从已完成的本次实例结束整个周期。 */
export function findUltimateDelivery(userId: string, id: string): ReminderDelivery | undefined {
  const pending = listPendingDeliveries(userId).find(item => item.id === id);
  const history = pending ? null : findHistoryEntry(userId, id);
  const item = pending ?? history?.deliveries[history.index];
  return item?.deliveryType === "终极提醒" ? item : undefined;
}

/** 归档原交付，一次替换待办文件，不沿用已提交时间或主动提醒领取状态。 */
export function replaceUltimateDelivery(userId: string, id: string, occurrenceId: string, scheduledAt: string, at: string): void {
  const store = loadPendingStore(userId);
  const current = store.deliveries.find(item => item.id === id && item.deliveryType === "终极提醒");
  const nextId = buildDeliveryId(occurrenceId);
  if (!current || store.deliveries.some(item => item.id === nextId) || findInHistory(userId, nextId)) {
    throw new DeliveryStoreError("invalid_transition");
  }
  const input = normalizeCreateInput({ ...current, occurrenceId, scheduledAt });
  store.deliveries = store.deliveries.filter(item => item.id !== id);
  insertSorted(store.deliveries, { ...input, id: nextId, status: "未提交", createdAt: at, updatedAt: at });
  const month = current.scheduledAt.slice(0, 7);
  const history = loadHistoryStore(userId, month);
  const archived = [...history];
  insertSorted(archived, { ...current, status: "已取消", cancelledAt: at, updatedAt: at });
  saveHistoryStore(userId, month, archived);
  try {
    savePendingStore(userId, store);
  } catch (error) {
    saveHistoryStore(userId, month, history);
    throw error;
  }
}

/** 批量取消：只处理 pending 中处于非终态的指定 Delivery，未知 id 静默跳过。 */
export function cancelDeliveries(
  userId: string,
  deliveryIds: string[],
  at = nowLocal()
): ReminderDelivery[] {
  const ids = new Set(deliveryIds.map((deliveryId) => normalizeDeliveryId(deliveryId)));
  if (ids.size === 0) return [];
  const store = loadPendingStore(userId);
  const cancelled: ReminderDelivery[] = [];
  const remaining: ReminderDelivery[] = [];
  for (const delivery of store.deliveries) {
    if (ids.has(delivery.id) && !TERMINAL_STATUSES.has(delivery.status)) {
      cancelled.push({ ...delivery, status: "已取消", cancelledAt: at, updatedAt: at });
      continue;
    }
    remaining.push(delivery);
  }
  if (cancelled.length === 0) return [];
  for (const delivery of cancelled) archiveDelivery(userId, delivery);
  savePendingStore(userId, { schemaVersion: RECORD_SCHEMA_VERSION, deliveries: remaining });
  return cancelled;
}

/** 宿主明确完成时，结束其全部终极提醒；包括此前被错误取消的历史交付。 */
export function completeUltimateDeliveriesForOwner(
  userId: string,
  ownerType: ScheduleOwnerType,
  ownerId: string,
  at = nowLocal()
): number {
  const pending = loadPendingStore(userId);
  const toComplete = pending.deliveries.filter((delivery) =>
    delivery.ownerType === ownerType && delivery.ownerId === ownerId && delivery.deliveryType === "终极提醒"
  );
  const historyDir = getHistoryDir(userId);
  const monthKeys = fs.existsSync(historyDir)
    ? fs.readdirSync(historyDir).filter((name) => /^\d{4}-\d{2}\.json$/.test(name)).map((name) => name.slice(0, -5))
    : [];
  const months = new Set([...monthKeys, ...toComplete.map((delivery) => delivery.scheduledAt.slice(0, 7))]);
  let completed = 0;

  for (const monthKey of [...months].sort()) {
    const history = loadHistoryStore(userId, monthKey);
    let changed = false;
    for (let index = 0; index < history.length; index += 1) {
      const delivery = history[index];
      if (delivery.ownerType !== ownerType || delivery.ownerId !== ownerId
        || delivery.deliveryType !== "终极提醒" || delivery.status !== "已取消") continue;
      const updated: ReminderDelivery = { ...delivery, status: "已完成", completedAt: at, updatedAt: at };
      delete updated.cancelledAt;
      history[index] = updated;
      completed += 1;
      changed = true;
    }
    for (const delivery of toComplete.filter((item) => item.scheduledAt.slice(0, 7) === monthKey)) {
      const updated: ReminderDelivery = { ...delivery, status: "已完成", completedAt: at, updatedAt: at };
      const existingIndex = history.findIndex((item) => item.id === delivery.id);
      if (existingIndex >= 0) {
        if (history[existingIndex].status !== "已完成") history[existingIndex] = updated;
      } else {
        insertSorted(history, updated);
      }
      completed += 1;
      changed = true;
    }
    if (changed) saveHistoryStore(userId, monthKey, history);
  }

  if (toComplete.length > 0) {
    const ids = new Set(toComplete.map((delivery) => delivery.id));
    savePendingStore(userId, {
      schemaVersion: RECORD_SCHEMA_VERSION,
      deliveries: pending.deliveries.filter((delivery) => !ids.has(delivery.id)),
    });
  }
  return completed;
}

/** 按扫描器计算的实例逾期结果推进或纠正状态；时间边界由共享实例解析器决定。 */
export function reconcileOverdueDeliveries(
  userId: string,
  overdueById: ReadonlyMap<string, boolean>,
  at = nowLocal()
): { promoted: number; deferred: number } {
  const store = loadPendingStore(userId);
  let promoted = 0;
  let deferred = 0;
  let changed = false;
  for (let index = 0; index < store.deliveries.length; index += 1) {
    const delivery = store.deliveries[index];
    const overdue = overdueById.get(delivery.id);
    if (delivery.deliveryType !== "终极提醒" || overdue === undefined) continue;
    if (overdue && delivery.status === "未提交") {
      store.deliveries[index] = { ...delivery, status: "已提交", submittedAt: at, updatedAt: at };
      promoted += 1;
      changed = true;
    } else if (!overdue && delivery.status === "已提交") {
      const updated: ReminderDelivery = {
        ...delivery,
        status: "未提交",
        proactiveClaimedAt: delivery.proactiveClaimedAt ?? delivery.submittedAt ?? at,
        updatedAt: at,
      };
      delete updated.submittedAt;
      store.deliveries[index] = updated;
      deferred += 1;
      changed = true;
    }
  }
  if (changed) savePendingStore(userId, store);
  return { promoted, deferred };
}

/** 到计划时刻领取主动对话，状态仍保持「未提交」；落盘后再由调度层入队。 */
export function claimDueProactiveDeliveries(userId: string, deliveryIds: string[], at = nowLocal(),
  beforeClaim?: (delivery: ReminderDelivery) => void): ReminderDelivery[] {
  const ids = new Set(deliveryIds);
  if (ids.size === 0) return [];
  const store = loadPendingStore(userId);
  const claimed: ReminderDelivery[] = [];
  for (let index = 0; index < store.deliveries.length; index += 1) {
    const delivery = store.deliveries[index];
    if (!ids.has(delivery.id) || delivery.deliveryType !== "终极提醒" || delivery.status !== "未提交"
      || delivery.proactiveClaimedAt || normalizeComparableTime(delivery.scheduledAt) > normalizeComparableTime(at)) continue;
    beforeClaim?.(delivery);
    const updated: ReminderDelivery = { ...delivery, proactiveClaimedAt: at, updatedAt: at };
    store.deliveries[index] = updated;
    claimed.push(updated);
  }
  if (claimed.length > 0) savePendingStore(userId, store);
  return claimed;
}

/** 测试专用：把 Delivery 存储根目录切换到临时目录。 */
export function setDeliveryStorageRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
}

/** 测试专用：恢复默认 Delivery 存储根目录。 */
export function clearDeliveryStoreForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
}

/** occurrenceId 到确定性 Delivery ID 的映射；同一 occurrence 的终极提醒永远得到同一个 id。 */
export function buildDeliveryId(occurrenceId: string): string {
  return `dlv_${occurrenceId.replace(/[: ]/g, "_")}`;
}

function applyTransition(
  delivery: ReminderDelivery,
  nextStatus: ReminderDeliveryStatus,
  at: string
): ReminderDelivery {
  const current = delivery.status;
  const allowed =
    (current === "未提交" && nextStatus === "已提交") ||
    (current === "已提交" && nextStatus === "已完成") ||
    ((current === "未提交" || current === "已提交") && (nextStatus === "已取消" || nextStatus === "已跳过"));
  if (!allowed) {
    throw new DeliveryStoreError("invalid_transition", `${current}->${nextStatus}`);
  }

  const next: ReminderDelivery = { ...delivery, status: nextStatus, updatedAt: at };
  if (nextStatus === "已提交") next.submittedAt = at;
  if (nextStatus === "已完成") next.completedAt = at;
  if (nextStatus === "已取消") next.cancelledAt = at;
  return next;
}

/** 归档到 scheduledAt 所属月份的文件；月份恒等于 scheduledAt.slice(0, 7)，范围查询才能精确定位。 */
function archiveDelivery(userId: string, delivery: ReminderDelivery): void {
  const monthKey = delivery.scheduledAt.slice(0, 7);
  const history = loadHistoryStore(userId, monthKey);
  insertSorted(history, delivery);
  saveHistoryStore(userId, monthKey, history);
}

function findInHistory(userId: string, deliveryId: string): boolean {
  return Boolean(findHistoryEntry(userId, deliveryId));
}

function findHistoryEntry(userId: string, deliveryId: string): {
  monthKey: string;
  index: number;
  deliveries: ReminderDelivery[];
} | null {
  const historyDir = getHistoryDir(userId);
  if (!fs.existsSync(historyDir)) return null;
  const files = fs.readdirSync(historyDir).filter((name) => name.endsWith(".json"));
  for (const file of files) {
    const monthKey = file.slice(0, -5);
    if (!/^\d{4}-\d{2}$/.test(monthKey)) continue;
    const entries = loadHistoryStore(userId, monthKey);
    const index = entries.findIndex((delivery) => delivery.id === deliveryId);
    if (index >= 0) return { monthKey, index, deliveries: entries };
  }
  return null;
}

/**
 * 已完成和已跳过的实例均不再生成。
 * 「已取消」表示该 occurrence 的提醒曾经失效，宿主或规则恢复后允许重新生成，因此不参与去重。
 */
function loadHistoryIdsForMonths(userId: string, monthKeys: string[]): Set<string> {
  const ids = new Set<string>();
  for (const monthKey of monthKeys) {
    for (const delivery of loadHistoryStore(userId, monthKey)) {
      if (delivery.status === "已完成" || delivery.status === "未完成" || delivery.status === "已跳过") ids.add(delivery.id);
    }
  }
  return ids;
}

/** 保持 (scheduledAt, id) 升序不变量的插入。 */
function insertSorted(list: ReminderDelivery[], delivery: ReminderDelivery): void {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (compareDeliveries(list[mid], delivery) <= 0) low = mid + 1;
    else high = mid;
  }
  list.splice(low, 0, delivery);
}

function compareDeliveries(left: ReminderDelivery, right: ReminderDelivery): number {
  return left.scheduledAt.localeCompare(right.scheduledAt) || left.id.localeCompare(right.id);
}

/** 升序数组中取 scheduledAt 日期部分落在 [startKey, endKey] 的切片；依赖 slice(0,10) 对有序数组单调。 */
function sliceByRange(
  deliveries: ReminderDelivery[],
  startKey: string,
  endKey: string
): ReminderDelivery[] {
  return deliveries.slice(lowerBound(deliveries, startKey), upperBound(deliveries, endKey));
}

function lowerBound(deliveries: ReminderDelivery[], startKey: string): number {
  let low = 0;
  let high = deliveries.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (deliveries[mid].scheduledAt.slice(0, 10) < startKey) low = mid + 1;
    else high = mid;
  }
  return low;
}

function upperBound(deliveries: ReminderDelivery[], endKey: string): number {
  let low = 0;
  let high = deliveries.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (deliveries[mid].scheduledAt.slice(0, 10) <= endKey) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** 纯整数运算枚举范围内月份的 YYYY-MM 键。 */
function monthKeysBetween(startKey: string, endKey: string): string[] {
  const [startYear, startMonth] = startKey.split("-").map(Number);
  const [endYear, endMonth] = endKey.split("-").map(Number);
  const keys: string[] = [];
  let cursor = startYear * 12 + (startMonth - 1);
  const last = endYear * 12 + (endMonth - 1);
  while (cursor <= last) {
    const year = Math.floor(cursor / 12);
    const month = (cursor % 12) + 1;
    keys.push(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
    cursor += 1;
  }
  return keys;
}

function uniqueMonths(monthKeys: string[]): string[] {
  return [...new Set(monthKeys)];
}

function normalizeCreateInput(raw: unknown): DeliveryCreateInput {
  const input = isRecord(raw) ? raw : {};
  if (typeof input.ownerType !== "string" || !OWNER_TYPES.has(input.ownerType as ScheduleOwnerType)) {
    throw new DeliveryStoreError("invalid_owner_type");
  }
  const ownerId = typeof input.ownerId === "string" ? input.ownerId.trim() : "";
  if (!ownerId) throw new DeliveryStoreError("invalid_owner_id");
  const reminderId = typeof input.reminderId === "string" ? input.reminderId.trim() : "";
  if (!reminderId) throw new DeliveryStoreError("invalid_reminder_id");
  const occurrenceId = typeof input.occurrenceId === "string" ? input.occurrenceId.trim() : "";
  if (!occurrenceId) throw new DeliveryStoreError("invalid_occurrence_id");
  const scheduledAt = typeof input.scheduledAt === "string" ? input.scheduledAt.trim() : "";
  if (!isScheduledAt(scheduledAt)) throw new DeliveryStoreError("invalid_scheduled_at", scheduledAt);
  if (
    typeof input.deliveryType !== "string" ||
    !DELIVERY_TYPES.has(input.deliveryType as ReminderDeliveryType)
  ) {
    throw new DeliveryStoreError("invalid_delivery_type");
  }
  return {
    ownerType: input.ownerType as ScheduleOwnerType,
    ownerId,
    reminderId,
    occurrenceId,
    scheduledAt,
    deliveryType: input.deliveryType as ReminderDeliveryType,
  };
}

function normalizeDeliveryId(raw: string): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) throw new DeliveryStoreError("invalid_delivery_id");
  return value;
}

function normalizeStatus(raw: string): ReminderDeliveryStatus {
  if (typeof raw !== "string" || !DELIVERY_STATUSES.has(raw as ReminderDeliveryStatus)) {
    throw new DeliveryStoreError("invalid_status", String(raw));
  }
  return raw as ReminderDeliveryStatus;
}

function normalizeRange(rangeStart: string, rangeEnd: string): { startKey: string; endKey: string } {
  const startKey = typeof rangeStart === "string" ? rangeStart.trim() : "";
  const endKey = typeof rangeEnd === "string" ? rangeEnd.trim() : "";
  if (!isDateKey(startKey) || !isDateKey(endKey) || startKey > endKey) {
    throw new DeliveryStoreError("invalid_range", `${startKey}~${endKey}`);
  }
  return { startKey, endKey };
}

function isScheduledAt(value: string): boolean {
  const match = SCHEDULED_AT_PATTERN.exec(value);
  if (!match) return false;
  return isRealDate(Number(match[1]), Number(match[2]), Number(match[3]))
    && (match[4] === undefined || (Number(match[4]) <= 23 && Number(match[5]) <= 59));
}

function isDateKey(value: string): boolean {
  const match = DATE_KEY_PATTERN.exec(value);
  if (!match) return false;
  return isRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function isRealDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** 比较用时间键：date-only 视为当天 00:00，保证 "2026-10-15" 与 "2026-10-15 00:00" 等价可比。 */
function normalizeComparableTime(value: string): string {
  return value.length === 10 ? `${value} 00:00` : value;
}

function loadPendingStore(userId: string): ReminderDeliveryStore {
  return loadStore(getPendingFilePath(userId), userId, "pending.json");
}

function savePendingStore(userId: string, store: ReminderDeliveryStore): void {
  saveStore(getPendingFilePath(userId), userId, store);
}

function loadHistoryStore(userId: string, monthKey: string): ReminderDelivery[] {
  return loadStore(getHistoryFilePath(userId, monthKey), userId, `${monthKey}.json`).deliveries;
}

function saveHistoryStore(userId: string, monthKey: string, deliveries: ReminderDelivery[]): void {
  saveStore(getHistoryFilePath(userId, monthKey), userId, {
    schemaVersion: RECORD_SCHEMA_VERSION,
    deliveries,
  });
}

function loadStore(filePath: string, userId: string, filename: string): ReminderDeliveryStore {
  if (!fs.existsSync(filePath)) return { schemaVersion: RECORD_SCHEMA_VERSION, deliveries: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "")) as unknown;
    if (!isRecord(parsed) || parsed.schemaVersion !== RECORD_SCHEMA_VERSION || !Array.isArray(parsed.deliveries)) {
      throw new Error("invalid delivery store shape");
    }
    const deliveries = parsed.deliveries as ReminderDelivery[];
    if (isSorted(deliveries)) return { schemaVersion: RECORD_SCHEMA_VERSION, deliveries };
    // 手工改文件可能破坏二分前提；只在内存中恢复顺序，不回写。
    logger.warn("Delivery 存储不是有序状态，已在内存中重排", { userId, filename });
    return { schemaVersion: RECORD_SCHEMA_VERSION, deliveries: [...deliveries].sort(compareDeliveries) };
  } catch (error) {
    logger.error("读取 Delivery 数据失败", { userId, filePath, error: String(error) });
    throw new DeliveryStoreError("read_failed");
  }
}

function saveStore(filePath: string, userId: string, store: ReminderDeliveryStore): void {
  const directory = path.dirname(filePath);
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
    fs.renameSync(tempPath, filePath);
    notifyDataChange(userId, "schedule");
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    logger.error("保存 Delivery 数据失败", { userId, filePath, error: String(error) });
    throw new DeliveryStoreError("write_failed");
  }
}

function isSorted(deliveries: ReminderDelivery[]): boolean {
  for (let index = 1; index < deliveries.length; index += 1) {
    if (compareDeliveries(deliveries[index - 1], deliveries[index]) > 0) return false;
  }
  return true;
}

/** 日历操作日志按用户追加，游标只在主对话成功后推进到读取时的位置。 */
export interface CalendarChange {
  actualAt?: string;
  timeAccuracy?: "inferred" | "exact";
  source: "frontend" | "agent" | "system";
  action: "complete" | "reopen" | "mark_incomplete" | "skip" | "postpone" | "finishSeries";
  ownerType: ScheduleOwnerType;
  ownerId: string;
  title: string;
  deliveryId: string;
  nextId?: string;
  before: string;
  after?: string;
  changedAt: string;
  recordedAtMs?: number;
  reason?: string;
}

function atomicWrite(file: string, content: string): void {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, content, "utf8");
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** 主动对话待发箱独立于完成状态，以实例 ID 去重。 */
export interface PendingChat {
  occurrenceId: string;
  scheduledAt: string;
  prompt: string;
  attempts: number;
  retryAt: number;
  reply?: string;
  sessionId?: string;
  inferenceStarted?: boolean;
}

export function readPendingChats(userId: string): PendingChat[] {
  const file = path.join(getDeliveryDir(userId), "chat-outbox.json");
  if (!fs.existsSync(file)) return [];
  const rows = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(rows)) throw new DeliveryStoreError("read_failed");
  return rows;
}

export function savePendingChats(userId: string, rows: PendingChat[]): void {
  const dir = getDeliveryDir(userId);
  fs.mkdirSync(dir, { recursive: true });
  atomicWrite(path.join(dir, "chat-outbox.json"), JSON.stringify(rows));
}

export function appendCalendarChange(userId: string, change: CalendarChange): void {
  try {
    const dir = getDeliveryDir(userId);
    fs.mkdirSync(dir, { recursive: true });
    const recordedAtMs = Date.now();
    const file = path.join(dir, "changes.jsonl");
    // 断电残行不能与下一条正常操作拼成同一行。
    let prefix = "";
    const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
    if (size) {
      const fd = fs.openSync(file, "r");
      const last = Buffer.alloc(1);
      try { fs.readSync(fd, last, 0, 1, size - 1); } finally { fs.closeSync(fd); }
      if (last[0] !== 10) prefix = "\n";
    }
    fs.appendFileSync(file, prefix + JSON.stringify({ ...change, recordedAtMs }) + "\n", "utf8");
    notifyCalendarChange(userId, change.source === "frontend" ? recordedAtMs : undefined);
  } catch (error) {
    logger.error("日历变更日志写入失败", { userId, error: String(error) });
  }
}

const processing = new Set<string>();

export function pendingCalendarChanges(userId: string) {
  if (processing.has(userId)) return;
  const dir = getDeliveryDir(userId);
  const file = path.join(dir, "changes.jsonl");
  const cursor = path.join(dir, "changes.cursor");
  if (!fs.existsSync(file)) return;
  const offset = () => fs.existsSync(cursor) ? Number(fs.readFileSync(cursor, "utf8")) || 0 : 0;
  const end = fs.statSync(file).size;
  const start = offset();
  if (start >= end) return;
  const bytes = Buffer.alloc(end - start);
  const fd = fs.openSync(file, "r");
  try { fs.readSync(fd, bytes, 0, bytes.length, start); } finally { fs.closeSync(fd); }
  const merged = new Map<string, CalendarChange>();
  const postponed = new Map<string, CalendarChange>();
  let lastEdit = 0;
  for (let position = 0; position < bytes.length;) {
    const lineStart = start + position;
    const newline = bytes.indexOf(10, position);
    const limit = newline < 0 ? bytes.length : newline;
    const line = bytes.toString("utf8", position, limit);
    position = limit + 1;
    if (!line) continue;
    let item: CalendarChange;
    try {
      item = JSON.parse(line);
      if (!item || typeof item.deliveryId !== "string" || !item.deliveryId ||
          typeof item.title !== "string" || typeof item.ownerId !== "string" ||
          typeof item.before !== "string" || typeof item.changedAt !== "string" ||
          !["event", "task"].includes(item.ownerType) ||
          !["frontend", "agent", "system"].includes(item.source) ||
          !["complete", "reopen", "mark_incomplete", "skip", "postpone", "finishSeries"].includes(item.action) ||
          !Number.isFinite(item.recordedAtMs ?? Date.parse(item.changedAt.replace(" ", "T") + ":00+08:00"))) {
        throw new Error("invalid calendar change");
      }
    } catch {
      // 原始日志保留，按字节位置隔离，重复读取不重复追加。
      const bad = path.join(dir, "changes-" + lineStart + ".bad");
      try {
        if (!fs.existsSync(bad)) {
          atomicWrite(bad, line);
          logger.warn("已隔离损坏的日历操作", { userId, lineStart });
        }
      } catch (error) { logger.error("日历残行备份失败", { userId, error: String(error) }); }
      continue;
    }
    const previous = merged.get(item.deliveryId);
    merged.delete(item.deliveryId);
    if (item.action === "finishSeries") {
      for (const [id, entry] of merged) {
        if (entry.ownerType === item.ownerType && entry.ownerId === item.ownerId) merged.delete(id);
      }
    }
    if (item.source !== "frontend") continue;
    lastEdit = item.recordedAtMs ?? new Date(item.changedAt.replace(" ", "T") + ":00+08:00").getTime();
    if (previous?.action === "complete" && item.action === "reopen") {
      const move = postponed.get(item.deliveryId);
      if (move) merged.set(item.deliveryId, move);
      continue;
    }
    if (previous?.action === "postpone" && item.action === "postpone") item.before = previous.before;
    if (item.action === "postpone" && item.nextId) postponed.set(item.nextId, item);
    merged.set(item.nextId ?? item.deliveryId, item);
  }
  const attempted = path.join(dir, "changes.attempt");
  const alreadyAttempted = () => fs.existsSync(attempted) && fs.readFileSync(attempted, "utf8") === String(end);
  return {
    lastEdit, end, alreadyAttempted,
    claim(background = false) {
      if (processing.has(userId) || offset() !== start || fs.statSync(file).size !== end) return;
      if (background) {
        // 在请求前持久化批次边界，超时和重启均不重复扣费。失败的记录仍可随下一次私聊带入。
        if (alreadyAttempted()) return;
        atomicWrite(attempted, String(end));
      }
      processing.add(userId);
      notifyCalendarChange(userId);
      return () => {
        // 会话执行期间可能又有新操作，释放后按最新游标恢复剩余等待时间。
        if (processing.delete(userId)) notifyCalendarChange(userId);
      };
    },
    changes: [...merged.values()],
    acknowledge() {
      try {
        if (offset() < end) atomicWrite(cursor, String(end));
      } catch (error) { logger.error("日历变更游标保存失败", { userId, error: String(error) }); }
    },
  };
}

function getDeliveryDir(userId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new DeliveryStoreError("invalid_user_id");
  const userRoot = path.resolve(storageRoot, userId);
  const relative = path.relative(storageRoot, userRoot);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new DeliveryStoreError("invalid_user_id");
  }
  return path.join(userRoot, "schedule", "delivery");
}

function getPendingFilePath(userId: string): string {
  return path.join(getDeliveryDir(userId), "pending.json");
}

function getHistoryDir(userId: string): string {
  return path.join(getDeliveryDir(userId), "history");
}

function getHistoryFilePath(userId: string, monthKey: string): string {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) throw new DeliveryStoreError("invalid_range", monthKey);
  return path.join(getHistoryDir(userId), `${monthKey}.json`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
