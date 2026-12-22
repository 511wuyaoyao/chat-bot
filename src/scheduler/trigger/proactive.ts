// 主动待发项的有效性、缓存和平台回执适配。
import type { TriggerDelivery } from "../../router/trigger/output";
import { triggerConfig } from "../../router/trigger/output";
import { savePendingChats, isProactiveFireFresh, DEFAULT_PROACTIVE_MAX_LATE_MS,
  type PendingChat } from "../../tools/schedule_tools/output";
import { logger, nowLocal } from "../../utils/output";
import type { InternalMessage } from "../../platform/output";
import type { QueuedMessage } from "../../router/output";

export function proactiveDelivery(options: Pick<TriggerDelivery, "valid" | "cachedReply" | "cachedSessionId" | "start" | "saveReply" | "finish">): TriggerDelivery {
  return { interruptible: false, progress: false, ...options };
}

export function dispatchProactiveChat(input: {
  userId: string; row: PendingChat; rows: PendingChat[]; inFlight: Set<PendingChat>;
  activeByUser: Map<string, Set<string>>; stopped: () => boolean;
  requestScan: (userId: string) => void; enqueue: (message: QueuedMessage) => void;
  buildMessage: (userId: string, prompt: string, nickname: string) => InternalMessage;
}) {
  const { userId, row, rows, inFlight, activeByUser, stopped, requestScan, enqueue, buildMessage } = input;
  const attempt = { ...row, attempts: row.attempts + 1, retryAt: Date.now() + 60_000 * (row.attempts + 1) };
  savePendingChats(userId, rows.map(item => item === row ? attempt : item));
  Object.assign(row, attempt);
  inFlight.add(row);
  const finish = (messageId: number | null, silent = false) => {
    if (!inFlight.delete(row) || stopped()) return;
    try {
      if (messageId !== null || silent) {
        rows.splice(rows.indexOf(row), 1);
        savePendingChats(userId, rows);
      } else logger.warn("主动提醒未送达", { userId, occurrenceId: row.occurrenceId, attempts: row.attempts });
    } finally { queueMicrotask(() => requestScan(userId)); }
  };
  const message = {
    ...buildMessage(userId, row.prompt, "系统扫描"), run: triggerConfig(),
    trigger: proactiveDelivery({
      valid: () => !stopped() && inFlight.has(row) && !!activeByUser.get(userId)?.has(row.occurrenceId)
        && isProactiveFireFresh(row.scheduledAt, nowLocal(), DEFAULT_PROACTIVE_MAX_LATE_MS),
      cachedReply: row.reply,
      cachedSessionId: row.sessionId,
      start() {
        row.inferenceStarted = true;
        savePendingChats(userId, rows);
      },
      saveReply(text, sessionId) {
        row.reply = text;
        row.sessionId = sessionId;
        savePendingChats(userId, rows);
      },
      finish: result => finish(result.messageId, result.status === "completed" && result.silent),
    }),
  };
  try { enqueue(message); }
  catch (error) { finish(null); throw error; }
}
