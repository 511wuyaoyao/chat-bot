/**
 * 个人管家（assistant）路由分支：调用 mainAgent，并在回复发送后回写消息 ID 与入队 topic-agent。
 */

import path from "path";
import type { ProgressCallback } from "../../../agent/agent-loop";
import { mainAgent } from "../../../agent/agents/main-agent/output";
import { enqueueDialogue } from "../../../agent/agents/topic-agent/queue";
import { recallUserMessage, set } from "../../../agent/session/output";
import type { InternalMessage } from "../../../platform/output";
import { takeBeforePrivateChat, type TriggerPreparation } from "../../trigger/output";
import { logger } from "../../../utils/logger";

export interface AssistantRouteParams {
  sessionId: string;
  userId: string;
  userPrompt: string;
  msg: InternalMessage;
  run?: Parameters<typeof mainAgent>[3];
  privateChat?: boolean;
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
  prepared?: TriggerPreparation;
  cachedReply?: string;
}

export interface AssistantRouteResult {
  outcome?: "silent" | "context_only" | "cancelled";
  reply: string | null;
  onReplySent?: (messageId: number | null) => void;
}

function mainContextDir(userId: string, sessionId: string): string {
  return path.join(process.cwd(), "data", userId, "session", sessionId, "main");
}

function topicContextDir(userId: string, sessionId: string): string {
  return path.join(process.cwd(), "data", userId, "session", sessionId, "topic");
}

/** 执行个人管家主对话链路。 */
export async function routeAssistantMessage(params: AssistantRouteParams): Promise<AssistantRouteResult> {
  const { sessionId, userId, userPrompt, msg, signal } = params;

  const { run } = params;
  const result = params.cachedReply ? {
    type: "reply" as const, content: params.cachedReply,
    confirm(id: number) {
      set(sessionId, { role: "assistant", content: params.cachedReply!, message_id: String(id) }, mainContextDir(userId, sessionId));
    },
  } : await mainAgent(sessionId, userId, userPrompt, run, {
    messageId: msg.message_id, signal, prepared: params.prepared,
    preceding: params.privateChat ? takeBeforePrivateChat(userId) : undefined,
    attentionContext: {
      platformMessage: {
        messageType: msg.message_type, groupId: msg.group_id, userId,
        sender: msg.sender, category: msg.category,
      },
    },
  });
  if (result.type === "failed") throw new Error(result.error);
  if (result.type !== "reply") return { reply: null, outcome: result.type };
  const reply = result.content;
  if (run?.writeContext === false) return { reply };

  return {
    reply,
    onReplySent: (assistantMessageId) => {
      if (assistantMessageId === null) return;
      const assistantMessageIdText = String(assistantMessageId);
      result.confirm(assistantMessageId);

      if (reply) {
        enqueueDialogue({
          userId,
          mainSessionId: sessionId,
          userMessage: userPrompt,
          assistantReply: reply,
          userMessageId: String(msg.message_id),
          assistantMessageId: assistantMessageIdText,
        });
      }
    },
  };
}

/** 清理个人管家模式下 main 与 topic 上下文中的撤回消息。 */
export function recallAssistantSession(userId: string, sessionId: string, messageId: number): void {
  const removedMain = recallUserMessage(sessionId, messageId, mainContextDir(userId, sessionId));
  const removedTopic = recallUserMessage(sessionId + "_topic", messageId, topicContextDir(userId, sessionId));
  logger.debug(`撤回 ${messageId}: main=${removedMain} topic=${removedTopic}`);
}
