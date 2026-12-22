/**
 * 消息网关：负责命令拦截、按用户模式分流到 routes/* 以及统一出站审计归档。
 */

import { triggerConfig, type AgentTriggerConfig, type TriggerPreparation } from "./trigger/output";
import { InternalMessage } from "../platform/output";
import { getOrCreateSession, switchSession } from "./data-index";
import { ProgressCallback } from "../agent/agent-loop";
import { set as archiveSet } from "./archive/set";
import { logger } from "../utils/logger";
import { commandRegistry } from "./commands/registry";
import { getUserRouteMode } from "./mode-state";
import { routeAssistantMessage, routeCodexMessage } from "./routes/output";

import "./commands/help";
import "./commands/start";
import "./commands/admin";
import "./commands/topic";
import "./commands/token";
import "./commands/codex";

export { getOrCreateSession };
export { switchSession };

export interface MessageRouterResult {
  outcome?: "silent" | "context_only" | "cancelled";
  sessionId?: string;
  reply: string | null;
  onReplySent?: (messageId: number | null) => void;
}

function afterDelivery(sid: string, result: MessageRouterResult): MessageRouterResult {
  if (!result.reply || !result.onReplySent) return result;
  let delivered = false;
  return { ...result, sessionId: sid, onReplySent(id) {
    if (id === null || delivered) return;
    delivered = true;
    archiveSet(sid, { role: "assistant", content: result.reply! });
    result.onReplySent!(id);
  } };
}

export async function messageRouter(
  msg: InternalMessage,
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
  options?: AgentTriggerConfig,
  prepared?: TriggerPreparation,
  cached?: { sessionId: string; content: string },
): Promise<MessageRouterResult> {
  const userId = String(msg.person_id ?? msg.user_id);
  const raw = msg.raw_message;
  if (!raw) return { reply: null };

  const sid = cached?.sessionId ?? getOrCreateSession(userId);

  // 内部触发固定交给个人助理，跳过命令解析和用户模式分流。
  if (options || msg.message_id < -1_000_000_000_000) {
    const run = options ?? triggerConfig();
    const result = await routeAssistantMessage({ sessionId: sid, userId, userPrompt: raw, msg, signal, run, prepared, cachedReply: cached?.content });
    return afterDelivery(sid, result);
  }

  const cmd = commandRegistry.match(raw);
  if (cmd) {
    logger.debug("命令执行", { userId, command: cmd.handler.name });
    return { reply: await cmd.handler.execute(userId, cmd.args) };
  }

  const userPrompt = buildUserPrompt(msg);
  const mode = getUserRouteMode(userId);
  const routeParams = {
    sessionId: sid,
    userId,
    userPrompt,
    privateChat: msg.message_type === "private",
    msg,
    onProgress,
    signal,
  };

  if (mode !== "codex") return afterDelivery(sid, await routeAssistantMessage(routeParams));
  const result = await routeCodexMessage(routeParams);

  if (result.reply) {
    archiveSet(sid, { role: "assistant", content: result.reply });
  }

  return {
    reply: result.reply,
    onReplySent: result.onReplySent,
  };
}

function buildUserPrompt(msg: InternalMessage): string {
  const currentMessage = msg.raw_message.trim() || "用户当前未输入额外文本。";
  const quotedMessage = msg.reply?.parsed_message?.trim();
  if (!quotedMessage) return msg.raw_message.trim();

  return [
    "用户引用了下面这条消息：",
    `发送者：${msg.reply?.user_id}`,
    `消息 ID：${msg.reply?.message_id}`,
    "引用内容：",
    quotedMessage,
    "",
    "用户当前发送：",
    currentMessage,
  ].join("\n");
}
