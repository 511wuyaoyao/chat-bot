/**
 * 主动消息调度：定时任务检查和内置主动对话。
 */

import { config } from "../config/output";
import { startScheduleChecker, stopAllScheduleCheckers } from "../tools/schedule_tools/output";
import { logger } from "../utils/logger";
import { PROACTIVE_MESSAGE } from "../prompt";
import { buildSystemMessage } from "./internal-message";
import type { QueuedMessage } from "../router/output";

const PROACTIVE_ID = "system_proactive";

export type ProactiveEnqueue = (msg: QueuedMessage) => void;

export function startProactive(enqueue: ProactiveEnqueue): () => void {
  for (const user of config.qq.users) {
    startScheduleChecker(user.id, async (uid, entry) => {
      try {
        const prompt = entry.id === PROACTIVE_ID
          ? entry.message || PROACTIVE_MESSAGE
          : entry.type === "recurring"
          ? buildReminderPrompt(entry)
          : buildReminderPrompt(entry);
        enqueue(buildSystemMessage(uid, prompt));
      } catch (err) {
        logger.error("轮询入队失败", { error: String(err), userId: uid });
      }
    });
  }

  return () => stopAllScheduleCheckers();
}

function buildReminderPrompt(entry: { id: string; type: string; entryTitle: string; triggerAt: string; message?: string }): string {
  const message = entry.message ? `提醒文案：${entry.message}\n` : "";
  return [
    `任务通知：${entry.entryTitle}（${entry.triggerAt.slice(0, 16)}）。`,
    message +
      `任务上下文：id=${entry.id} type=${entry.type} status=fired triggerAt=${entry.triggerAt.slice(0, 16)} awaitingReply=true。`,
    "请用自然的中文通知用户。不要向用户暴露内部任务字段。",
  ].join("\n");
}


