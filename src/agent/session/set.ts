/**
 * Session 上下文写入 — 只操作 context.json
 * archive 写入由独立的 router/archive 模块负责
 */

import fs from "fs";
import path from "path";
import { sessionDir, ensureDir } from "./utils/storage";
import { StoredMessage } from "./utils/types";
import { logger } from "../../utils/logger";
import { nowISO, nowMs } from "../../utils/time-utils";

// ====== 兼容读取入口 ======

export function getCache(sessionId: string, baseDir?: string): StoredMessage[] {
  return load(sessionId, baseDir);
}

// ====== 磁盘读写 ======

function load(sessionId: string, baseDir?: string): StoredMessage[] {
  try {
    const fp = path.join(sessionDir(sessionId, baseDir), "context.json");
    if (!fs.existsSync(fp)) return [];
    const data = JSON.parse(fs.readFileSync(fp, "utf-8"));
    return Array.isArray(data) ? data : [];
  } catch (err) {
    logger.warn("上下文加载失败", { sessionId, error: String(err) });
    return [];
  }
}

function persist(sessionId: string, msgs: StoredMessage[], baseDir?: string): void {
  try {
    ensureDir(sessionId, baseDir);
    fs.writeFileSync(
      path.join(sessionDir(sessionId, baseDir), "context.json"),
      JSON.stringify(msgs, null, 2),
      "utf-8"
    );
  } catch (err) {
    logger.warn("上下文保存失败", { sessionId, error: String(err) });
  }
}

/** 在保持内存缓存同步的前提下批量修改 context.json。 */
export function mutateContext(
  sessionId: string,
  mutator: (msgs: StoredMessage[]) => boolean | void,
  baseDir?: string
): boolean {
  const msgs = load(sessionId, baseDir);
  const changed = mutator(msgs);
  if (changed === false) return false;
  persist(sessionId, msgs, baseDir);
  return true;
}

// ====== 对外接口 ======

let _idSeq = 0;

/** 存入一条消息到 context.json。自动注入 id + timestamp。baseDir 仅 agentLoop 内部使用 */
export function set(sessionId: string, msg: StoredMessage, baseDir?: string): StoredMessage {
  const msgs = load(sessionId, baseDir);
  const timestamp = nowMs();
  const enriched: StoredMessage = {
    ...msg,
    message_id: msg.message_id === undefined ? undefined : String(msg.message_id),
    id: msg.id || `${timestamp}_${++_idSeq}`,
    timestamp: msg.timestamp || timestamp,
  };
  msgs.push(enriched);
  persist(sessionId, msgs, baseDir);
  return enriched;
}

/** 替换本会话有效 attention；旧版本清空正文，保留标记、时间戳与删除元数据。 */
export function replaceAttention(sessionId: string, content: string, baseDir?: string): void {
  mutateContext(sessionId, (messages) => {
    let changed = false;
    for (const message of messages) {
      if (message.attention !== true) continue;
      if (message.content !== null) {
        message.content = null;
        changed = true;
      }
      if (!message.deleted) {
        message.deleted = true;
        message.deletedReason = "attention_replaced";
        message.deletedAt = `${nowISO()} 北京时间`;
        changed = true;
      }
    }
    if (!content) return changed;
    const timestamp = nowMs();
    messages.push({
      role: "system",
      content,
      attention: true,
      id: `${timestamp}_${++_idSeq}`,
      timestamp,
    });
  }, baseDir);
}

export function updateMessageTopicByMessageIds(
  sessionId: string,
  messageIds: string[],
  topic: string,
  baseDir?: string
): number {
  const targets = new Set(messageIds.map(String).filter(Boolean));
  if (targets.size === 0 || !topic.trim()) return 0;

  const msgs = load(sessionId, baseDir);
  let updated = 0;
  for (const msg of msgs) {
    if (msg.message_id && targets.has(String(msg.message_id))) {
      msg.topic = topic;
      updated++;
    }
  }

  if (updated > 0) persist(sessionId, msgs, baseDir);
  return updated;
}

/**
 * 给一轮对话覆盖写入 topic。
 * 轮次范围：本轮用户消息 → 本轮最终 assistant 回复，区间内的工具调用与工具结果消息一并标注；
 * 区间不越过下一条用户消息。assistantMessageId 缺失或找不到时，退化为标注到本轮结束。
 */
export function updateMessageTopicByRound(
  sessionId: string,
  round: { userMessageId?: string; assistantMessageId?: string },
  topic: string,
  baseDir?: string
): number {
  const normalizedTopic = topic.trim();
  const userMessageId = String(round.userMessageId ?? "").trim();
  if (!normalizedTopic || !userMessageId) return 0;

  const msgs = load(sessionId, baseDir);
  const start = msgs.findIndex(
    (msg) => msg.message_id !== undefined && String(msg.message_id) === userMessageId
  );
  if (start < 0) return 0;

  const assistantMessageId = String(round.assistantMessageId ?? "").trim();
  let end = msgs.length - 1;
  if (assistantMessageId) {
    const found = msgs.findIndex(
      (msg, index) => index >= start && msg.message_id !== undefined && String(msg.message_id) === assistantMessageId
    );
    if (found >= 0) end = found;
  }

  for (let i = start + 1; i <= end; i++) {
    if (msgs[i].role === "user") {
      end = i - 1;
      break;
    }
  }

  let updated = 0;
  for (let i = start; i <= end; i++) {
    msgs[i].topic = normalizedTopic;
    updated++;
  }

  if (updated > 0) persist(sessionId, msgs, baseDir);
  return updated;
}

export function updateLatestAssistantMessageId(
  sessionId: string,
  messageId: string,
  baseDir?: string
): boolean {
  if (!messageId) return false;

  const msgs = load(sessionId, baseDir);
  for (let i = msgs.length - 1; i >= 0; i--) {
    const msg = msgs[i];
    if (msg.role === "assistant" && !msg.tool_calls) {
      msg.message_id = String(messageId);
      persist(sessionId, msgs, baseDir);
      return true;
    }
  }
  return false;
}

export function latestAssistantUsageSince(
  sessionId: string,
  since: number,
  baseDir?: string
): unknown | undefined {
  const msg = latestFinalAssistantSince(load(sessionId, baseDir), since);
  return msg?.usage;
}

export function updateLatestAssistantCompactionHintsSince(
  sessionId: string,
  since: number,
  hints: NonNullable<StoredMessage["compactionHints"]>,
  baseDir?: string
): boolean {
  if (!hints.topicWritten && !hints.dataMutated) return false;

  const msgs = load(sessionId, baseDir);
  const msg = latestFinalAssistantSince(msgs, since);
  if (!msg) return false;

  msg.compactionHints = {
    ...(msg.compactionHints || {}),
    ...hints,
  };
  persist(sessionId, msgs, baseDir);
  return true;
}

function latestFinalAssistantSince(
  msgs: StoredMessage[],
  since: number
): StoredMessage | undefined {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const msg = msgs[i];
    if (
      msg.role === "assistant" &&
      !msg.tool_calls &&
      typeof msg.timestamp === "number" &&
      msg.timestamp >= since
    ) {
      return msg;
    }
  }
  return undefined;
}

/** 撤回：按 message_id 删除整轮对话（user + 后续所有 assistant/tool/system，直到下一条 user） */
export function recallUserMessage(
  sessionId: string,
  messageId: number | string,
  baseDir?: string
): boolean {
  const targetMessageId = String(messageId);
  const msgs = load(sessionId, baseDir);
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role === "user" && msgs[i].message_id === targetMessageId) {
      // 计算要删除的范围：从当前 user 到下一个 user 之前（或到末尾）
      let end = i + 1;
      while (end < msgs.length && msgs[end].role !== "user") {
        end++;
      }
      msgs.splice(i, end - i);
      persist(sessionId, msgs, baseDir);
      return true;
    }
  }
  return false;
}
