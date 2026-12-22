/**
 * 消息队列：负责串行处理、引用中断、撤回和归档。
 */

import { InternalMessage, Platform } from "../platform/output";
import { createTrigger, type AgentTriggerConfig, type TriggerDelivery, type TriggerPreparation } from "./trigger/output";
import { messageRouter } from "./message-router";
import { getOrCreateSession } from "./data-index";
import { set as archiveSet } from "./archive/set";
import { handleRecall, isAssistantRoute } from "./recall";
import { logger } from "../utils/logger";
import { config } from "../config/output";
import { nowMs } from "../utils/time-utils";

interface MessageRecord {
  sessionId: string;
  personId: string;
  expiresAt?: number;
  assistant?: boolean;
}

export type QueuedMessage = InternalMessage & {
  run?: AgentTriggerConfig;
  trigger?: TriggerDelivery;
};
const key = (uid: string, id: number) => JSON.stringify([uid, id]);
const recalledIds = new Map<string, number>();

export function isRecalled(messageId: number, uid?: string): boolean {
  pruneExpiredRecalledIds();
  if (uid !== undefined) return recalledIds.has(key(uid, messageId));
  return [...recalledIds.keys()].some(k => JSON.parse(k)[1] === messageId);
}

export class MessageQueue {
  private pending: QueuedMessage[] = [];
  private running = false;
  private controller: AbortController | null = null;
  private currentMsg: QueuedMessage | null = null;
  private platform: Platform | null = null;
  private messageMap = new Map<string, MessageRecord>();
  private progressIds = new Set<number>();

  constructor(private readonly fallbackReplies: ReadonlySet<string> = new Set()) {}

  private pruneRecords(): void {
    const now = nowMs();
    for (const [id, record] of this.messageMap) {
      if (record.expiresAt !== undefined && record.expiresAt <= now) this.messageMap.delete(id);
    }
  }

  setAdapter(platform: Platform): void {
    this.platform = platform;
  }

  private getPlatform(): Platform {
    if (!this.platform) throw new Error("MessageQueue: platform 未注入");
    return this.platform;
  }

  /** 内部业务按来源创建入口，合并后才进入串行队列。 */
  trigger<T>(options: Partial<AgentTriggerConfig>, build: (userId: string, events: readonly T[]) => QueuedMessage) {
    return createTrigger<T>(options, (userId, events, run) => {
      const message = build(userId, events);
      if (messagePersonId(message) !== userId) throw new Error("Trigger user mismatch");
      this.enqueue({ ...message, run });
    });
  }

  enqueue(msg: QueuedMessage): void {
    const uid = messagePersonId(msg);
    this.pruneRecords();
    if (isRecalled(msg.message_id, uid)) {
      msg.trigger?.finish?.({ status: "skipped", invoked: false, sent: false, messageId: null, silent: false });
      logger.debug("skip recalled message enqueue", { user_id: uid, recalled_message_id: msg.message_id });
      return;
    }

    // 同一来源只保留最新待处理版本，出队后由来源适配复核。
    if (msg.trigger?.key) {
      const index = this.pending.findIndex(item => item.trigger?.key === msg.trigger?.key && messagePersonId(item) === uid);
      if (index >= 0) {
        const queuedRevision = this.pending[index].trigger?.revision;
        if (queuedRevision === msg.trigger.revision ||
            (typeof queuedRevision === "number" && typeof msg.trigger.revision === "number" &&
              queuedRevision >= msg.trigger.revision)) {
          msg.trigger.finish?.({ status: "skipped", invoked: false, sent: false, messageId: null, silent: false });
          return;
        }
        const replaced = this.pending.splice(index, 1)[0];
        replaced.trigger?.finish?.({ status: "skipped", invoked: false, sent: false, messageId: null, silent: false });
      }
    }
    // 来源适配决定是否写入聊天归档，缓存重试不重复归档。
    if (msg.run?.writeContext !== false && msg.trigger?.archive !== false && !msg.trigger?.cachedReply) {
      const sid = getOrCreateSession(uid);
      archiveSet(sid, { role: "user", content: msg.raw_message });
      this.messageMap.set(key(uid, msg.message_id), { sessionId: sid, personId: uid });
    }
    this.pending.push(msg);

    const active = this.currentMsg;
    if (msg.reply && this.controller && active && active.trigger?.interruptible !== false
      && messagePersonId(active) === uid && active.message_type === msg.message_type
      && String(active.group_id) === String(msg.group_id)
      && (msg.reply.message_id === active.message_id || this.progressIds.has(msg.reply.message_id))) {
      logger.debug("收到引用回复，中断当前 Agent 处理");
      this.controller.abort();
    }

    this.startConsumer();
  }

  private startConsumer(): void {
    if (this.running || !this.pending.length) return;
    this.running = true;
    void this.consume().catch(error => {
      logger.error("消息队列处理失败", { error: String(error) });
    }).finally(() => {
      this.running = false;
      // 同步跳过失效提醒时，同一批次可能又有新消息入队。
      this.startConsumer();
    });
  }

  recall(userId: string, messageId: number): void {
    const currentMessageId = this.currentMsg?.message_id;
    this.pruneRecords();
    const matched = currentMessageId === messageId && !!this.currentMsg && messagePersonId(this.currentMsg) === userId;
    logger.info("recall event received", {
      user_id: userId,
      recalled_message_id: messageId,
      current_message_id: currentMessageId,
      matched,
    });

    this.pending = this.pending.filter(m => {
      const removed = m.message_id === messageId && messagePersonId(m) === userId;
      if (removed) m.trigger?.finish?.({ status: "skipped", invoked: false, sent: false, messageId: null, silent: false });
      return !removed;
    });

    if (matched && this.controller) {
      logger.debug("abort current message after recall", {
        recalled_message_id: messageId,
        current_message_id: currentMessageId,
        matched,
      });
      this.controller.abort();
    }

    const id = key(userId, messageId);
    rememberRecalledId(id);

    const record = this.messageMap.get(id);
    if (!record) return;

    handleRecall(record.personId, record.sessionId, messageId, record.assistant);
    this.messageMap.delete(id);
  }

  private async consume(): Promise<void> {
    while (this.pending.length > 0) {
      const msg = this.pending.shift()!;
      if (isRecalled(msg.message_id, messagePersonId(msg))) {
        msg.trigger?.finish?.({ status: "skipped", invoked: false, sent: false, messageId: null, silent: false });
        logger.debug("skip recalled message processing", { recalled_message_id: msg.message_id });
        continue;
      }

      this.currentMsg = msg;
      this.controller = new AbortController();
      const controller = this.controller;
      const signal = controller.signal;
      const uid = messagePersonId(msg);
      const platformUserId = String(msg.user_id);
      const progressMsgIds = this.progressIds = new Set<number>();
      const shouldStop = () => signal.aborted || isRecalled(msg.message_id, uid);
      const id = key(uid, msg.message_id);
      const record = this.messageMap.get(id);
      const attempt = msg.trigger;
      let sent: number | null = null;
      let silent = false;
      let invoked = false;
      let skipped = false;
      let failure: string | undefined;
      let prepared: TriggerPreparation | undefined;

      try {
        if (record) {
          record.sessionId = getOrCreateSession(uid);
          record.assistant = isAssistantRoute(uid);
        }
        if (attempt?.valid && !attempt.valid()) { skipped = true; continue; }
        if (attempt?.prepare && !attempt.cachedReply) {
          prepared = attempt.prepare();
          if (!prepared) { skipped = true; continue; }
        }
        invoked = !msg.run?.forceSilent && msg.run?.invokeAgent !== false && !attempt?.cachedReply;
        if (invoked) attempt?.start?.();
        const cached = attempt?.cachedReply && attempt.cachedSessionId
          ? { content: attempt.cachedReply, sessionId: attempt.cachedSessionId } : undefined;
        const reply: Awaited<ReturnType<typeof messageRouter>> = attempt?.cachedReply && !cached
          ? { reply: attempt.cachedReply } : await messageRouter(
          msg,
          async (_toolName, desc) => {
            if (msg.run?.forceSilent || msg.trigger?.progress === false || shouldStop()) return;
            const id = await this.getPlatform().sendMessage(msg.message_type, platformUserId, desc, msg.group_id);
            if (!id) return;
            progressMsgIds.add(id);
            if (shouldStop()) await this.getPlatform().recallMessage(id);
          },
          signal, msg.run, prepared, cached
        );
        if (shouldStop() || reply.outcome === "cancelled") { skipped = true; continue; }
        silent = !!msg.run?.forceSilent || reply.outcome === "silent" || reply.outcome === "context_only";
        if (silent) prepared?.acknowledge?.();
        if (!shouldStop() && !silent && reply.reply) {
          if (attempt) {
            if ((attempt.valid && !attempt.valid()) || !reply.reply.trim() || this.fallbackReplies.has(reply.reply.trim())) { skipped = true; continue; }
            if (!attempt.cachedReply) attempt.saveReply?.(reply.reply, reply.sessionId);
          }
          const replyMessageId = await this.getPlatform().sendMessage(msg.message_type, platformUserId, reply.reply, msg.group_id,
            attempt?.saveReply || attempt?.cachedReply ? undefined : signal);
          if (shouldStop() && replyMessageId) {
            await this.getPlatform().recallMessage(replyMessageId);
          } else if (replyMessageId !== null) {
            sent = replyMessageId;
            prepared?.acknowledge?.();
            reply.onReplySent?.(replyMessageId);
          }
        }
      } catch (err) {
        failure = String(err);
        if (!shouldStop()) {
          logger.error("message processing failed", { error: String(err) });
        }
      } finally {
        try { prepared?.release?.(); }
        catch (error) { logger.error("触发领取释放失败", { uid, error: String(error) }); }
        this.currentMsg = null;
        this.controller = null;
        if (record) record.expiresAt = nowMs() + Math.max(0, config.agent.recalledIdTtlSeconds) * 1000;
        try { attempt?.finish?.({ status: skipped ? "skipped" : failure || (!silent && sent === null) ? "failed" : "completed",
          invoked, sent: sent !== null, messageId: sent, silent, error: failure }); }
        catch (error) { logger.error("主动提醒回执保存失败", { uid, error: String(error) }); }
        for (const progressId of progressMsgIds) {
          try { await this.getPlatform().recallMessage(progressId); }
          catch (error) { logger.warn("撤回进度消息失败", { uid, error: String(error) }); }
        }
      }
    }
  }

}

function messagePersonId(msg: InternalMessage): string {
  return String(msg.person_id ?? msg.user_id);
}

function rememberRecalledId(messageId: string): void {
  pruneExpiredRecalledIds();
  const ttlMs = Math.max(0, config.agent.recalledIdTtlSeconds) * 1000;
  if (ttlMs <= 0) return;
  recalledIds.set(messageId, nowMs() + ttlMs);
}

function pruneExpiredRecalledIds(): void {
  const current = nowMs();
  for (const [messageId, expiresAt] of recalledIds) {
    if (expiresAt > current) continue;
    recalledIds.delete(messageId);
  }
}
