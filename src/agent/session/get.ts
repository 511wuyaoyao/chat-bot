/**
 * 上下文窗口构建
 * 返回：[system_prompt, ...history]；attention 按写入位置进入历史。
 * checkpoint 截断了有效 attention 时，将其补在摘要之后。
 */

import { StoredMessage } from "./utils/types";
import { getCache } from "./set";
import { logger } from "../../utils/logger";

function toolCallIds(msg: StoredMessage): string[] {
  if (msg.role !== "assistant" || !Array.isArray(msg.tool_calls)) return [];
  return msg.tool_calls
    .map((tc) => (tc as { id?: unknown }).id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

function toApiMessage(msg: StoredMessage): StoredMessage {
  if (msg.role === "assistant") {
    const apiMsg: StoredMessage = { role: "assistant", content: msg.content };
    if (msg.tool_calls) apiMsg.tool_calls = msg.tool_calls;
    if (msg.name) apiMsg.name = msg.name;
    return apiMsg;
  }

  if (msg.role === "tool") {
    return {
      role: "tool",
      content: msg.content,
      tool_call_id: msg.tool_call_id,
    };
  }

  if (msg.role === "system") {
    return { role: "system", content: msg.content };
  }

  const apiMsg: StoredMessage = { role: "user", content: msg.content };
  if (msg.name) apiMsg.name = msg.name;
  return apiMsg;
}

function sanitizeHistory(sessionId: string, history: StoredMessage[]): StoredMessage[] {
  const result: StoredMessage[] = [];

  for (let i = 0; i < history.length; i++) {
    const msg = history[i];
    const expectedToolIds = toolCallIds(msg);

    if (msg.role === "tool") {
      logger.warn("过滤孤立 tool 消息，避免 OpenAI tool_calls 校验失败", {
        sessionId,
        tool_call_id: msg.tool_call_id,
      });
      continue;
    }

    if (expectedToolIds.length === 0) {
      result.push(toApiMessage(msg));
      continue;
    }

    const toolMessages: StoredMessage[] = [];
    let cursor = i + 1;
    while (cursor < history.length && history[cursor].role === "tool") {
      toolMessages.push(history[cursor]);
      cursor++;
    }

    const actualIds = new Set(toolMessages.map((toolMsg) => toolMsg.tool_call_id).filter(Boolean));
    const complete = expectedToolIds.every((id) => actualIds.has(id));

    if (!complete) {
      logger.warn("过滤不完整 tool_calls 历史片段，避免 OpenAI tool_calls 校验失败", {
        sessionId,
        expectedToolIds,
        actualToolIds: Array.from(actualIds),
      });
      i = cursor - 1;
      continue;
    }

    result.push(toApiMessage(msg));
    result.push(...toolMessages.map(toApiMessage));
    i = cursor - 1;
  }

  return result;
}

function fromLatestCheckpoint(history: StoredMessage[]): StoredMessage[] {
  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i];
    if (msg.role === "assistant" && msg.compactionLayer === "checkpoint") {
      return history.slice(i);
    }
  }
  return history;
}

/** 获取完整上下文窗口数组。baseDir 仅 agentLoop 内部使用 */
export function get(
  sessionId: string,
  userId: string,
  opts?: { systemPrompt?: string; baseDir?: string; history?: StoredMessage[] }
): StoredMessage[] {
  const history = opts?.history ?? getCache(sessionId, opts?.baseDir);
  const activeHistory = history.filter((msg) => msg.deleted !== true);
  const activeAttention = [...activeHistory].reverse().find((msg) => msg.role === "system" && msg.attention === true);
  const windowHistory = fromLatestCheckpoint(activeHistory);
  const safeHistory = sanitizeHistory(sessionId, windowHistory);
  const systemContent = opts?.systemPrompt ?? "你是用户的个人助理。请根据上下文自然回复。";

  return [
    { role: "system", content: systemContent },
    ...safeHistory,
    ...(activeAttention && !windowHistory.includes(activeAttention) ? [toApiMessage(activeAttention)] : []),
  ];
}
