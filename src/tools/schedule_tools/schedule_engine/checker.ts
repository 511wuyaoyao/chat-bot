/**
 * 轮询器 — 检测到期任务 + 刷新重复规则
 * 执行顺序：先写状态 → 再执行回调，普通提醒等待用户回应后再关闭或排期。
 */

import {
  acknowledgeSchedule,
  calcNextRepeat,
  getDueSchedules,
  getFollowUpSchedules,
  listSchedules,
  normalizeScheduleStore,
  reschedule,
} from "./schedule-engine";
import { ScheduleEntry } from "./types";
import { logger } from "../../../utils/logger";

const timers = new Map<string, NodeJS.Timeout[]>();
const PROACTIVE_ID = "system_proactive";

/** 轮询器交给调度层的最小到期信息，不暴露引擎的状态机结构。 */
export interface ScheduleDueItem {
  id: string;
  type: "recurring" | "once";
  entryTitle: string;
  triggerAt: string;
  message?: string;
}

export type DueCallback = (userId: string, entry: ScheduleDueItem) => Promise<void>;

function toDueItem(entry: ScheduleEntry): ScheduleDueItem {
  return {
    id: entry.id,
    type: entry.type,
    entryTitle: entry.entryTitle,
    triggerAt: entry.triggerAt,
    ...(entry.message === undefined ? {} : { message: entry.message }),
  };
}

export function start(userId: string, onDue: DueCallback): void {
  if (timers.has(userId)) stop(userId);
  const list: NodeJS.Timeout[] = [];
  normalizeScheduleStore(userId);

  // 启动时输出当前定时任务状态
  const all = listSchedules(userId);
  logger.info("轮询器启动", {
    userId,
    total: all.length,
    enabled: all.filter(e => e.enabled).length,
    tasks: all.map(e => `${e.id}(${e.entryTitle}) type=${e.type} triggerAt=${e.triggerAt} enabled=${e.enabled}`),
  });

  // 启动时立即检查并执行到期任务（处理重启期间错过的任务）
  (async () => {
    try {
      const dueNow = getDueSchedules(userId);
      if (dueNow.length > 0) {
        logger.info("启动时发现到期任务，开始执行", {
          userId,
          count: dueNow.length,
          tasks: dueNow.map(e => `${e.entryTitle} @ ${e.triggerAt}`),
        });
        for (const e of dueNow) {
          await handleDue(userId, e, onDue);
        }
        logger.info("启动时到期任务执行完毕", { userId, count: dueNow.length });
      }
    } catch (err) {
      logger.error("启动检查异常", { error: String(err), userId });
    }
  })();

  // 到点任务检查: 15s
  list.push(setInterval(() => {
    (async () => {
      try {
        const due = getDueSchedules(userId);
        if (due.length > 0) {
          logger.debug("提醒任务到期", {
            userId,
            count: due.length,
            tasks: due.map(e => `${e.entryTitle} triggerAt=${e.triggerAt}`),
          });
        }
        for (const e of due) {
          await handleDue(userId, e, onDue);
        }
      } catch (err) {
        logger.error("提醒任务检查异常", { error: String(err), userId });
      }
    })();
  }, 15_000));

  // 待回应跟进检查: 60s
  list.push(setInterval(() => {
    (async () => {
      try {
        const followUps = getFollowUpSchedules(userId);
        if (followUps.length > 0) {
          logger.debug("提醒任务待回应跟进", {
            userId,
            count: followUps.length,
            tasks: followUps.map(e => `${e.entryTitle} lastPromptAt=${e.followUp?.lastPromptAt}`),
          });
        }
        for (const e of followUps) {
          await handleFollowUp(userId, e, onDue);
        }
      } catch (err) {
        logger.error("提醒任务跟进异常", { error: String(err), userId });
      }
    })();
  }, 60_000));

  // 兜底归一化: 5min（修复过期静音、旧数据状态等）
  list.push(setInterval(() => {
    (async () => {
      try {
        const result = normalizeScheduleStore(userId);
        if (result.changed) {
          logger.info("提醒任务兜底归一化完成", {
            userId,
            repaired: result.repaired,
          });
        }
      } catch (err) {
        logger.error("提醒任务兜底归一化异常", { error: String(err), userId });
      }
    })();
  }, 300_000));

  timers.set(userId, list);
  logger.info("轮询器已启动", { userId });
}

export function stop(userId: string): void {
  const list = timers.get(userId);
  if (list) { list.forEach(clearInterval); timers.delete(userId); }
  logger.info("轮询器已停止", { userId });
}

export function stopAll(): void {
  for (const uid of timers.keys()) stop(uid);
}

// ====== 处理逻辑 ======

async function handleDue(userId: string, e: ScheduleEntry, onDue: DueCallback): Promise<void> {
  if (e.id === PROACTIVE_ID) {
    await handleProactive(userId, e, onDue);
    return;
  }
  acknowledgeSchedule(userId, e.id, "fired");
  logger.info("提醒任务触发并等待回应", { userId, task: e.entryTitle, triggerAt: e.triggerAt, type: e.type });
  try {
    await onDue(userId, toDueItem(e));
    logger.info("提醒任务回调完成", { userId, task: e.entryTitle });
  } catch (err) {
    logger.error("提醒任务回调失败（保留待回应状态）", { userId, task: e.entryTitle, error: String(err) });
  }
}

async function handleFollowUp(userId: string, e: ScheduleEntry, onDue: DueCallback): Promise<void> {
  acknowledgeSchedule(userId, e.id, "followed_up");
  logger.info("提醒任务跟进", { userId, task: e.entryTitle, retryCountToday: e.followUp?.retryCountToday });
  try {
    await onDue(userId, toDueItem(e));
    logger.info("提醒任务跟进回调完成", { userId, task: e.entryTitle });
  } catch (err) {
    logger.error("提醒任务跟进回调失败", { userId, task: e.entryTitle, error: String(err) });
  }
}

async function handleProactive(userId: string, e: ScheduleEntry, onDue: DueCallback): Promise<void> {
  if (!e.repeatRule) return;
  const next = calcNextRepeat(e.repeatRule, e.triggerAt);
  if (!next) {
    logger.warn("主动对话重复规则解析失败，无法排期下次", { userId, task: e.entryTitle, rule: e.repeatRule });
    return;
  }
  acknowledgeSchedule(userId, e.id, "fired");
  logger.info("主动对话触发", { userId, triggerAt: e.triggerAt, next });
  try {
    await onDue(userId, toDueItem(e));
  } catch (err) {
    logger.error("主动对话回调失败", { userId, error: String(err) });
  } finally {
    reschedule(userId, e.id, next);
    logger.info("主动对话已重新排期", { userId, next });
  }
}
