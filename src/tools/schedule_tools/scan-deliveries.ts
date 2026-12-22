/**
 * 每用户交付扫描。
 * 为全部 Event/Task 补齐滑动窗口内的终极提醒、回填最近逾期项，并在实例结束后推进到「已提交」；
 * 到计划时刻且开启主动对话的条目独立产出「待发言事项」——本模块只返回数据，入队发送由调度层完成。
 */

import { logger } from "../../utils/logger";
import { nowLocal, shiftProjectMinutes } from "../../utils/time-utils";
import { expandOccurrenceRules, isOccurrenceOverdue } from "../../utils/schedule-parser/output";
import type { ScheduleOwnerType, TimeRule, Urgency } from "./types";
import { completeNonRecurringEventIfReady, readEvents } from "./event/output";
import { completeNonRecurringTaskIfReady, readTasks } from "./task/output";
import {
  cancelAllPendingDeliveriesForOwner,
  claimDueProactiveDeliveries,
  completeUltimateDeliveriesForOwner,
  createDeliveries,
  ensureOwnerReminder,
  listPendingDeliveries,
  reconcileOverdueDeliveries,
  syncUltimateDeliveriesForOwner,
} from "./delivery/output";


/** 服务恢复时主动对话允许的最大滞后。 */
export const DEFAULT_PROACTIVE_MAX_LATE_MS = 30 * 60_000;

/** 本轮应由 Event/Task 触发的一次主动对话；只返回数据，不负责发送。 */
export interface ProactiveChatFire {
  ownerType: ScheduleOwnerType;
  ownerId: string;
  occurrenceId: string;
  deliveryId: string;
  title: string;
  scheduledAt: string;
  urgency: Urgency;
  description?: string;
  sourceText?: string;
}

export interface DeliveryScanSummary {
  /** 参与本轮扫描的宿主数量。 */
  owners: number;
  /** 窗口内新生成的终极提醒数量。 */
  created: number;
  /** 因规则变化或宿主取消被取消的数量。 */
  cancelled: number;
  /** 历史补齐生成的终极提醒数量。 */
  backfilled: number;
  /** 实例结束后被推进到「已提交」的数量。 */
  promoted: number;
  /** 单个宿主同步失败的数量；失败不影响其他宿主。 */
  failedOwners: number;
  /** 本轮在计划时刻领取、开启主动对话且在新鲜度窗口内的待发言事项。 */
  proactiveFires: ProactiveChatFire[];
  /** 领取时已超出新鲜度窗口、因此没有开口的数量。 */
  proactiveSuppressed: number;
  /** 刚到计划时刻、应由 Windows 桌面通知的交付。 */
  desktopFires: Array<{ deliveryId: string; ownerType: ScheduleOwnerType; title: string; scheduledAt: string }>;
}

interface ScanHost {
  ownerType: ScheduleOwnerType;
  ownerId: string;
  status: string;
  updatedAt: string;
  timeRules: TimeRule[];
  title: string;
  urgency: Urgency;
  description?: string;
  sourceText?: string;
  proactiveChat?: boolean;
}

/**
 * 扫描一个用户的全部宿主。
 * 只维护状态与归档，并把「刚到计划时刻 + 开启主动对话」的事项作为数据返回；消息发送由调度层完成。
 */
export function runUserDeliveryScan(
  userId: string,
  now = nowLocal(),
  options: { windowDays?: number; proactiveMaxLateMs?: number; onBoundary?: (at: string) => void;
    stage?: (fire: ProactiveChatFire) => void; onActive?: (id: string) => void; onFailure?: () => void } = {}
): DeliveryScanSummary {
  const summary: DeliveryScanSummary = {
    owners: 0,
    created: 0,
    cancelled: 0,
    backfilled: 0,
    promoted: 0,
    failedOwners: 0,
    proactiveFires: [],
    proactiveSuppressed: 0,
    desktopFires: [],
  };
  const maxLateMs = options.proactiveMaxLateMs ?? DEFAULT_PROACTIVE_MAX_LATE_MS;
  const hosts: ScanHost[] = [];

  for (const host of readHosts(userId, options.onFailure)) {
    hosts.push(host);
    summary.owners += 1;
    try {
      if (host.ownerType === "task" && host.status === "pending"
        && completeNonRecurringTaskIfReady(userId, host.ownerId)) {
        host.status = "completed";
      }
      if (host.ownerType === "event" && host.status === "confirmed"
        && completeNonRecurringEventIfReady(userId, host.ownerId)) {
        host.status = "completed";
      }
      if (host.status === "completed") {
        completeUltimateDeliveriesForOwner(userId, host.ownerType, host.ownerId, host.updatedAt);
        continue;
      }
      if (host.status === "cancelled") {
        summary.cancelled += cancelAllPendingDeliveriesForOwner(userId, host.ownerType, host.ownerId);
        continue;
      }
      const result = syncUltimateDeliveriesForOwner(
        userId,
        { ownerType: host.ownerType, ownerId: host.ownerId, timeRules: host.timeRules },
        { now, windowDays: options.windowDays, cancelStale: true }
      );
      summary.created += result.created;
      summary.cancelled += result.cancelled;
      summary.backfilled += backfillLatestOverdue(userId, host, now);
    } catch (error) {
      summary.failedOwners += 1;
      options.onFailure?.();
      logger.error("终极提醒同步失败", {
        userId,
        ownerType: host.ownerType,
        ownerId: host.ownerId,
        error: String(error),
      });
    }
  }

  try {
    const hostByKey = new Map(hosts.map((host) => [`${host.ownerType}:${host.ownerId}`, host]));
    for (const delivery of listPendingDeliveries(userId, { deliveryType: "终极提醒" })) {
      if (delivery.scheduledAt.length !== 16 || !isProactiveFireFresh(delivery.scheduledAt, now, 2 * 60_000)) continue;
      const host = hostByKey.get(`${delivery.ownerType}:${delivery.ownerId}`);
      if (!host || host.status === "completed" || host.status === "cancelled") continue;
      summary.desktopFires.push({ deliveryId: delivery.id, ownerType: delivery.ownerType, title: host.title, scheduledAt: delivery.scheduledAt });
    }
    const proactiveIds = listPendingDeliveries(userId, { deliveryType: "终极提醒", status: "未提交" })
      .filter((delivery) => {
        const host = hostByKey.get(`${delivery.ownerType}:${delivery.ownerId}`);
        return host?.proactiveChat === true && host.status !== "completed" && host.status !== "cancelled";
      })
      .map((delivery) => delivery.id);
    claimDueProactiveDeliveries(userId, proactiveIds, now, delivery => {
      const host = hostByKey.get(`${delivery.ownerType}:${delivery.ownerId}`);
      if (!host) return;
      if (!isProactiveFireFresh(delivery.scheduledAt, now, maxLateMs)) {
        summary.proactiveSuppressed += 1;
        return;
      }
      const fire: ProactiveChatFire = {
        ownerType: delivery.ownerType,
        ownerId: delivery.ownerId,
        occurrenceId: delivery.occurrenceId,
        deliveryId: delivery.id,
        title: host.title,
        scheduledAt: delivery.scheduledAt,
        urgency: host.urgency,
      };
      if (host.description !== undefined) fire.description = host.description;
      if (host.sourceText !== undefined) fire.sourceText = host.sourceText;
      options.stage?.(fire);
      summary.proactiveFires.push(fire);
    });
    const overdueById = new Map<string, boolean>();
    const occurrencesByHostDay = new Map<string, Map<string, ReturnType<typeof expandOccurrenceRules>["occurrences"][number]>>();
    for (const delivery of listPendingDeliveries(userId, { deliveryType: "终极提醒" })) {
      const host = hostByKey.get(`${delivery.ownerType}:${delivery.ownerId}`);
      if (!host || host.status === "completed" || host.status === "cancelled") continue;
      const dateKey = delivery.scheduledAt.slice(0, 10);
      const cacheKey = `${delivery.ownerType}:${delivery.ownerId}:${dateKey}`;
      let occurrences = occurrencesByHostDay.get(cacheKey);
      if (!occurrences) {
        const expanded = expandOccurrenceRules({
          ownerType: host.ownerType,
          ownerId: host.ownerId,
          timeRules: host.timeRules,
          rangeStart: `${dateKey} 00:00`,
          rangeEnd: `${dateKey} 23:59`,
        });
        occurrences = new Map(expanded.occurrences.map((occurrence) => [occurrence.occurrenceId, occurrence]));
        occurrencesByHostDay.set(cacheKey, occurrences);
      }
      const occurrence = occurrences.get(delivery.occurrenceId);
      if (!occurrence) continue;
      if (host.proactiveChat) options.onActive?.(delivery.occurrenceId);
      // 日程开始负责提醒，结束负责逾期。全天事项由午夜换日统一处理。
      if (delivery.scheduledAt.length === 16 && options.onBoundary) {
        if (delivery.scheduledAt > now) options.onBoundary(delivery.scheduledAt);
        if (host.ownerType === "event" && occurrence.endsAt > now) options.onBoundary(occurrence.endsAt);
      }
      // 全天事项只有日期，不应在当天 00:01 就进入逾期列表。
      overdueById.set(delivery.id, delivery.scheduledAt.length === 10
        ? dateKey < now.slice(0, 10)
        : isOccurrenceOverdue(occurrence, now));
    }
    summary.promoted = reconcileOverdueDeliveries(userId, overdueById, now).promoted;
  } catch (error) {
    options.onFailure?.();
    logger.error("终极提醒扫描状态更新失败", { userId, error: String(error) });
  }

  return summary;
}

/**
 * 新鲜度窗口：只对「刚刚到点」的事项开口，避免停机或历史补齐后一次刷出一堆旧消息。
 * 带时刻的实例按 maxLateMs 判断；全天（date-only）实例当天任意一轮都算新鲜，否则夜里关机就永不触发。
 * marker 的触发（marker/proactive-fire.ts）复用同一判定。
 */
export function isProactiveFireFresh(scheduledAt: string, now: string, maxLateMs: number): boolean {
  if (scheduledAt.length === 10) return scheduledAt === now.slice(0, 10);
  const earliest = shiftProjectMinutes(now, -Math.ceil(maxLateMs / 60_000));
  if (!earliest) return false;
  return scheduledAt >= earliest && scheduledAt <= now;
}

/** 读取宿主列表；单个文件损坏只影响该类型，不阻塞另一类型。同一轮内复用，promote 后不再回读。 */
function readHosts(userId: string, onFailure?: () => void): ScanHost[] {
  const hosts: ScanHost[] = [];
  try {
    for (const event of readEvents(userId)) {
      const host: ScanHost = {
        ownerType: "event",
        ownerId: event.id,
        status: event.status,
        updatedAt: event.updatedAt,
        timeRules: event.timeRules,
        title: event.title,
        urgency: event.urgency,
      };
      if (event.description !== undefined) host.description = event.description;
      if (event.sourceText !== undefined) host.sourceText = event.sourceText;
      if (event.proactiveChat === true) host.proactiveChat = true;
      hosts.push(host);
    }
  } catch (error) {
    onFailure?.();
    logger.error("交付扫描读取 Event 失败", { userId, error: String(error) });
  }
  try {
    for (const task of readTasks(userId)) {
      const host: ScanHost = {
        ownerType: "task",
        ownerId: task.id,
        status: task.status,
        updatedAt: task.updatedAt,
        timeRules: task.timeRules,
        title: task.title,
        urgency: task.urgency,
      };
      if (task.description !== undefined) host.description = task.description;
      if (task.sourceText !== undefined) host.sourceText = task.sourceText;
      if (task.proactiveChat === true) host.proactiveChat = true;
      hosts.push(host);
    }
  } catch (error) {
    onFailure?.();
    logger.error("交付扫描读取 Task 失败", { userId, error: String(error) });
  }
  return hosts;
}

/**
 * 历史补齐：宿主最近一次逾期实例早于滑动窗口时，为它补一条终极提醒。
 * 没有这一步，规则早已结束的宿主在「待确认逾期项」里会没有可操作的交付。
 */
function backfillLatestOverdue(userId: string, host: ScanHost, now: string): number {
  const pending = listPendingDeliveries(userId, {
    ownerType: host.ownerType,
    ownerId: host.ownerId,
    deliveryType: "终极提醒",
  });
  const nowComparable = comparableTime(now);
  if (pending.some((delivery) => comparableTime(delivery.scheduledAt) <= nowComparable)) return 0;

  const earliestDateKey = earliestRuleDateKey(host.timeRules);
  if (!earliestDateKey) return 0;

  const expanded = expandOccurrenceRules({
    ownerType: host.ownerType,
    ownerId: host.ownerId,
    timeRules: host.timeRules,
    rangeStart: `${earliestDateKey} 00:00`,
    rangeEnd: now,
  });
  const overdue = expanded.occurrences.filter((occurrence) => isOccurrenceOverdue(occurrence, now));
  const latest = overdue[overdue.length - 1];
  if (!latest) return 0;

  const reminderId = ensureOwnerReminder(userId, host);
  return createDeliveries(userId, [
    {
      ownerType: host.ownerType,
      ownerId: host.ownerId,
      reminderId,
      occurrenceId: latest.occurrenceId,
      scheduledAt: latest.scheduledAt,
      deliveryType: "终极提醒" as const,
    },
  ]).length;
}

function earliestRuleDateKey(timeRules: TimeRule[]): string | null {
  const keys = timeRules.map((rule) => rule.startAt.slice(0, 10)).sort((left, right) => left.localeCompare(right));
  return keys[0] ?? null;
}

/** date-only 时间视为当天 00:00，与其他比较逻辑保持一致。 */
function comparableTime(value: string): string {
  return value.length === 10 ? `${value} 00:00` : value;
}
