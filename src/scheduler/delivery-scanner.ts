/** 交付时间调度。每位用户只保留最近边界，所有用户共用一个一次性定时器。 */
import { config } from "../config/output";
import {
  collectMarkerProactiveFires, runUserDeliveryScan, readPendingChats, savePendingChats,
  isProactiveFireFresh, DEFAULT_PROACTIVE_MAX_LATE_MS, type PendingChat,
} from "../tools/schedule_tools/output";
import { dispatchProactiveChat } from "./trigger/output";
import { buildProactiveChatPrompt } from "../prompt/output";
import { logger, nowLocal, onDataChange } from "../utils/output";
import { buildSystemMessage } from "./internal-message";
import { showDesktopDeliveryToast, stopDesktopDeliveryToasts } from "./desktop-notifier";
import type { ProactiveEnqueue } from "./proactive";

export function startDeliveryScanner(enqueue: ProactiveEnqueue): () => void {
  const users = new Set(config.qq.users.map(user => user.id));
  const deadlines = new Map<string, number>();
  const dirty = new Set(users);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queued = false;
  let stopped = false;
  let scanning: string | undefined;
  const activeByUser = new Map<string, Set<string>>();
  const inFlight = new Set<PendingChat>();
  const outboxes = new Map<string, PendingChat[]>();

  function requestScan(userId: string) {
    if (stopped) return;
    dirty.add(userId);
    if (!queued) {
      queued = true;
      queueMicrotask(flush);
    }
  }

  function dispatch(userId: string, row: PendingChat, rows: PendingChat[]) {
    dispatchProactiveChat({ userId, row, rows, inFlight, activeByUser,
      stopped: () => stopped, requestScan, enqueue, buildMessage: buildSystemMessage });
  }

  function reconcile(userId: string, time: Date) {
    const now = nowLocal(time);
    // 换日时补齐滑动窗口、全天交付与下一天的标记。
    let next = new Date(time.getFullYear(), time.getMonth(), time.getDate() + 1).getTime();
    const onBoundary = (at: string) => {
      const ms = new Date(at.replace(" ", "T") + ":00").getTime();
      if (ms > time.getTime() && ms < next) next = ms;
    };
    const rows = outboxes.get(userId) ?? readPendingChats(userId);
    outboxes.set(userId, rows);
    const active = new Set<string>();
    activeByUser.set(userId, active);
    const onActive = (id: string) => active.add(id);
    let incomplete = false;
    const onFailure = () => { incomplete = true; };
    const stage = (fire: Parameters<typeof buildProactiveChatPrompt>[0] & { occurrenceId: string }) => {
      if (rows.some(row => row.occurrenceId === fire.occurrenceId)) return;
      const row = { occurrenceId: fire.occurrenceId, scheduledAt: fire.scheduledAt,
        prompt: buildProactiveChatPrompt(fire), attempts: 0, retryAt: 0 };
      savePendingChats(userId, [...rows, row]);
      rows.push(row);
    };
    try {
      const summary = runUserDeliveryScan(userId, now, { onBoundary, stage, onActive, onFailure });
      for (const fire of summary.desktopFires) showDesktopDeliveryToast(userId, fire);
    } catch (error) {
      onFailure();
      logger.error("交付对账失败", { userId, error: String(error) });
    }
    try {
      collectMarkerProactiveFires(userId, now, { onBoundary, stage, onActive, onFailure });
    } catch (error) {
      onFailure();
      logger.error("标记提醒处理失败", { userId, error: String(error) });
    }
    if (incomplete) next = Math.min(next, time.getTime() + 60_000);
    for (const row of [...rows]) {
      if (inFlight.has(row)) continue;
      // 推理可能已产生业务写入。待发箱只可重发已缓存的正文，不能重跑整条工具链。
      if (row.inferenceStarted && !row.reply) {
        logger.error("主动提醒推理未完成，停止整轮重放", { userId, occurrenceId: row.occurrenceId });
        rows.splice(rows.indexOf(row), 1);
        savePendingChats(userId, rows);
        continue;
      }
      if (incomplete && !active.has(row.occurrenceId)) continue;
      if (!active.has(row.occurrenceId) || row.attempts >= 3 ||
          !isProactiveFireFresh(row.scheduledAt, now, DEFAULT_PROACTIVE_MAX_LATE_MS)) {
        logger.warn("主动提醒已失效或达到重试上限", { userId, occurrenceId: row.occurrenceId });
        rows.splice(rows.indexOf(row), 1);
        savePendingChats(userId, rows);
      } else if (row.retryAt > time.getTime()) {
        next = Math.min(next, row.retryAt);
      } else {
        dispatch(userId, row, rows);
      }
    }
    deadlines.set(userId, next);
  }

  function flush() {
    queued = false;
    if (stopped) return;
    clearTimeout(timer);
    const time = new Date();
    for (const [id, at] of deadlines) if (at <= time.getTime()) dirty.add(id);
    for (const id of dirty) {
      dirty.delete(id);
      scanning = id;
      try { reconcile(id, time); }
      catch (error) {
        logger.error("主动提醒调度失败", { userId: id, error: String(error) });
        deadlines.set(id, Date.now() + 60_000);
      } finally { scanning = undefined; }
    }
    let next = Infinity;
    for (const at of deadlines.values()) next = Math.min(next, at);
    if (Number.isFinite(next)) timer = setTimeout(flush, Math.max(0, next - Date.now()));
  }

  // 同一次操作可能依次写宿主、交付和归档，等同步写入结束后只对账一次。
  const unsubscribe = onDataChange((userId, area) => {
    if (area !== "schedule" && area !== "settings") return;
    if (userId === undefined) {
      for (const id of users) dirty.add(id);
    } else {
      if (userId === scanning || !users.has(userId)) return;
      dirty.add(userId);
    }
    if (!queued) {
      queued = true;
      queueMicrotask(flush);
    }
  });
  flush();
  return () => {
    stopped = true;
    unsubscribe();
    clearTimeout(timer);
    stopDesktopDeliveryToasts();
  };
}
