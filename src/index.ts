/**
 * 个人管家 Bot 入口。
 */

import { validateConfig } from "./config/output";
import { FALLBACK_API_ERROR, FALLBACK_EMPTY_REPLY, FALLBACK_ALL_DONE, FALLBACK_CANNOT_RESPOND } from "./messages";
import "./tools";
import { recordTokenUsage } from "./agent/output";
import { Platform, InternalMessage, MsgHeartbeat } from "./platform/output";
import { getOrCreateSession, MessageQueue } from "./router/output";
import { startCalendarDebounce, startDeliveryScanner, startProactive } from "./scheduler/output";
import { startAccountingSync } from "./tools/accounting_tools/output";
import { startMiHealthSync } from "./tools/health_tools/output";
import { buildHealthPrompt } from "./prompt/trigger/output";
import { buildSystemMessage } from "./scheduler/output";
import { HEALTH_EVENT_MESSAGES } from "./messages";
import type { HealthNotice } from "./tools/health_tools/output";
import { logger, cleanOldLogs } from "./utils/logger";
import { startDebugServer } from "./debug-panel/output";
import { WindowsActivityMonitor, resolveActivityUserId } from "./tools/activity_tools/output";

async function main() {
  await cleanOldLogs();
  logger.info("个人管家 Bot 启动中...");

  const errors = validateConfig();
  if (errors.length > 0) {
    for (const err of errors) logger.error(err);
    if (errors.some((e) => e.includes("DEEPSEEK_API_KEY"))) process.exit(1);
  }

  const queue = new MessageQueue(new Set([FALLBACK_API_ERROR, FALLBACK_EMPTY_REPLY, FALLBACK_ALL_DONE, FALLBACK_CANNOT_RESPOND]));
  const platform = new Platform({
    onMessage: async (msg: InternalMessage) => { queue.enqueue(msg); },
    onRecall: (uid: string, id: number) => { queue.recall(uid, id); },
    onTokenUsage: (userId: string, actor: string, usage: unknown) => {
      recordTokenUsage({
        userId,
        mainSessionId: getOrCreateSession(userId),
        actor,
        usage,
      });
    },
  });
  queue.setAdapter(platform);

  platform.start();

  let heartbeat = new MsgHeartbeat(platform);
  heartbeat.start();

  let stopProactive = startProactive((msg) => queue.enqueue(msg));
  let stopDeliveryScanner = startDeliveryScanner(msg => queue.enqueue(msg));
  let stopCalendarDebounce = startCalendarDebounce(msg => queue.enqueue(msg));
  const stopAccountingSync = startAccountingSync();
  const healthTrigger = queue.trigger<HealthNotice>({ forceSilent: false }, (id, [notice]) => ({
    ...buildSystemMessage(id, buildHealthPrompt(notice), HEALTH_EVENT_MESSAGES.source),
    trigger: { valid: notice.valid,
      start: notice.startInference, finish: notice.finish },
  }));
  const stopMiHealthSync = startMiHealthSync(notice => healthTrigger.emit(notice.userId, notice));
  const activityUserId = resolveActivityUserId();
  const activityMonitor = activityUserId ? new WindowsActivityMonitor(activityUserId) : undefined;
  const stopActivityMonitor = activityMonitor?.start() ?? (() => undefined);
  const stopDebugServer = startDebugServer({
    onPlatformReload: () => platform.reloadTransport(),
    onHeartbeatReload: () => {
      heartbeat.stop();
      heartbeat = new MsgHeartbeat(platform);
      heartbeat.start();
    },
    onAccessReload: () => {
      stopDeliveryScanner();
      stopDeliveryScanner = startDeliveryScanner(msg => queue.enqueue(msg));
      stopCalendarDebounce();
      stopCalendarDebounce = startCalendarDebounce(msg => queue.enqueue(msg));
      stopProactive();
      stopProactive = startProactive((msg) => queue.enqueue(msg));
    },
  });

  const shutdown = () => {
    logger.info("正在关闭...");
    heartbeat.stop();
    stopProactive();
    stopDeliveryScanner();
    stopCalendarDebounce();
    stopAccountingSync();
    stopMiHealthSync();
    healthTrigger.stop();
    stopActivityMonitor();
    stopDebugServer?.();
    platform.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  logger.error("启动失败", { error: String(err) });
  process.exit(1);
});
