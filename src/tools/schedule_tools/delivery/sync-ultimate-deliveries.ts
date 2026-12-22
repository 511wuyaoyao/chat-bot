/**
 * 单个 Event/Task 宿主的终极提醒同步。
 * 展开宿主在滑动窗口内的实例，幂等生成终极提醒，并按需取消窗口内失效或宿主已结束的未提交交付。
 */

import { logger } from "../../../utils/logger";
import { nowLocal, shiftDateKey } from "../../../utils/time-utils";
import { expandOccurrenceRules } from "../../../utils/schedule-parser/output";
import { createReminder } from "../reminder/output";
import type { ScheduleOwnerType, TimeRule } from "../types";
import { cancelDeliveries, completeUltimateDeliveriesForOwner, createDeliveries, listPendingDeliveries } from "./delivery-store";
import { readDeliverySettings } from "./delivery-settings";

export interface DeliverySyncOwner {
  ownerType: ScheduleOwnerType;
  ownerId: string;
  timeRules: TimeRule[];
}

export interface DeliverySyncOptions {
  /** 同步基准时间，缺省为当前本地时间；测试可传固定值。 */
  now?: string;
  /** 滑动窗口半径（天），缺省读取前端设置页保存的交付设置。 */
  windowDays?: number;
  /** 是否取消窗口内已不再对应任何实例的未提交交付；规则变更与宿主删除场景应为 true。 */
  cancelStale?: boolean;
}

export interface DeliverySyncResult {
  created: number;
  cancelled: number;
}

/**
 * 幂等同步一个宿主的终极提醒。
 * 生成范围是"今天前后各 N 天"的滑动窗口；窗口外的历史交付不会被取消，避免误杀滑出窗口的未完成项。
 */
export function syncUltimateDeliveriesForOwner(
  userId: string,
  owner: DeliverySyncOwner,
  options: DeliverySyncOptions = {}
): DeliverySyncResult {
  const now = options.now ?? nowLocal();
  // 调用时读取设置，保证设置页保存后无需重启立即生效
  const windowDays = options.windowDays ?? readDeliverySettings().deliveryWindowDays;
  const todayKey = now.slice(0, 10);
  const startDateKey = shiftDateKey(todayKey, -windowDays);
  const endDateKey = shiftDateKey(todayKey, windowDays);

  const reminderId = ensureOwnerReminder(userId, owner);
  const expanded = expandOccurrenceRules({
    ownerType: owner.ownerType,
    ownerId: owner.ownerId,
    timeRules: owner.timeRules,
    rangeStart: `${startDateKey} 00:00`,
    rangeEnd: `${endDateKey} 23:59`,
  });
  if (expanded.errors.length > 0) {
    logger.warn("终极提醒同步时规则展开失败", {
      userId,
      ownerType: owner.ownerType,
      ownerId: owner.ownerId,
      errors: expanded.errors,
    });
  }

  const created = createDeliveries(
    userId,
    expanded.occurrences.map((occurrence) => ({
      ownerType: owner.ownerType,
      ownerId: owner.ownerId,
      reminderId,
      occurrenceId: occurrence.occurrenceId,
      scheduledAt: occurrence.scheduledAt,
      deliveryType: "终极提醒" as const,
    }))
  ).length;

  let cancelled = 0;
  if (options.cancelStale) {
    const validIds = new Set(expanded.occurrences.map((occurrence) => occurrence.occurrenceId));
    const stale = listPendingDeliveries(userId, {
      ownerType: owner.ownerType,
      ownerId: owner.ownerId,
      deliveryType: "终极提醒",
      status: "未提交",
    }).filter((delivery) => {
      const scheduledKey = delivery.scheduledAt.slice(0, 10);
      return scheduledKey >= startDateKey && scheduledKey <= endDateKey && !validIds.has(delivery.occurrenceId);
    });
    cancelled = cancelDeliveries(userId, stale.map((delivery) => delivery.id)).length;
  }

  return { created, cancelled };
}

/** 幂等获取宿主的默认 Reminder ID；生成交付必须绑定该 ID。 */
export function ensureOwnerReminder(userId: string, owner: DeliverySyncOwner): string {
  return createReminder(userId, { ownerType: owner.ownerType, ownerId: owner.ownerId }).id;
}

/** 取消宿主全部未结束的终极提醒；宿主删除或宿主进入终态时使用。 */
export function cancelAllPendingDeliveriesForOwner(
  userId: string,
  ownerType: ScheduleOwnerType,
  ownerId: string
): number {
  const pending = listPendingDeliveries(userId, { ownerType, ownerId, deliveryType: "终极提醒" });
  return cancelDeliveries(userId, pending.map((delivery) => delivery.id)).length;
}

/** 宿主明确完成后结束全部终极提醒，失败由下一轮扫描重试。 */
export function completeUltimateDeliveriesBestEffort(
  userId: string,
  ownerType: ScheduleOwnerType,
  ownerId: string,
  at = nowLocal()
): void {
  try {
    completeUltimateDeliveriesForOwner(userId, ownerType, ownerId, at);
  } catch (error) {
    logger.error("完成宿主后同步终极提醒失败", { userId, ownerType, ownerId, error: String(error) });
  }
}

/**
 * 写路径专用：交付同步失败只记日志，绝不影响宿主创建/修改的结果。
 * 漏掉的交付会由调度层扫描器在下一个周期补齐。
 */
export function syncUltimateDeliveriesBestEffort(
  userId: string,
  owner: DeliverySyncOwner,
  options: DeliverySyncOptions = {}
): void {
  try {
    syncUltimateDeliveriesForOwner(userId, owner, options);
  } catch (error) {
    logger.error("创建或修改宿主后同步终极提醒失败", {
      userId,
      ownerType: owner.ownerType,
      ownerId: owner.ownerId,
      error: String(error),
    });
  }
}

/** 写路径专用：交付取消失败只记日志，绝不影响宿主删除的结果。 */
export function cancelPendingDeliveriesBestEffort(
  userId: string,
  ownerType: ScheduleOwnerType,
  ownerId: string
): void {
  try {
    cancelAllPendingDeliveriesForOwner(userId, ownerType, ownerId);
  } catch (error) {
    logger.error("删除宿主后取消终极提醒失败", {
      userId,
      ownerType,
      ownerId,
      error: String(error),
    });
  }
}
