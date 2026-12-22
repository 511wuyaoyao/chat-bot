/**
 * Debug Sessions 页面数据分组工具。
 */

import type { DebugMessage, DebugSession, VisibilityFilters } from "../types";

export function groupSessionsByPerson(sessions: DebugSession[]): Record<string, DebugSession[]> {
  return sessions.reduce<Record<string, DebugSession[]>>((groups, session) => {
    const personId = session.personId || session.userId || "unknown";
    if (!groups[personId]) groups[personId] = [];
    groups[personId].push(session);
    return groups;
  }, {});
}

export function sessionMessageCount(session: DebugSession): number {
  if (typeof session.totalMessageCount === "number") return session.totalMessageCount;
  if (typeof session.messageCount === "number") return session.messageCount;
  const actors = Array.isArray(session.actors) ? session.actors : [];
  return actors.reduce((total, actor) => total + (actor.messageCount ?? 0), 0);
}

export function sessionActiveMessageCount(session: DebugSession): number {
  if (typeof session.activeMessageCount === "number") return session.activeMessageCount;
  const actors = Array.isArray(session.actors) ? session.actors : [];
  return actors.reduce((total, actor) => total + (actor.activeMessageCount ?? actor.messageCount ?? 0), 0);
}

export function shouldShowMessageInSession(message: DebugMessage, filters: VisibilityFilters): boolean {
  const isCheckpoint = message.role === "assistant" && message.compactionLayer === "checkpoint" && message.deleted !== true;
  const isCompressed = message.deleted === true || (!isCheckpoint && message.compactionLayer !== undefined && message.compactionLayer !== null);
  const topic = typeof message.topic === "string" ? message.topic.trim() : "";
  const isTool = message.role === "tool" || Boolean(message.tool_calls) || Boolean(message.tool_call_id);

  if (filters.topicOnly && !topic) return false;
  if (filters.hideDeleted && isCompressed) return false;
  if (!isCompressed && filters.hideTools && isTool) return false;
  return true;
}

/** 最高层 checkpoint 之前的历史已被摘要替代；隐藏压缩内容时保留最后一个 checkpoint 及之后的消息。 */
export function visibleSessionMessages(messages: DebugMessage[], filters: VisibilityFilters): DebugMessage[] {
  let start = 0;
  if (filters.hideDeleted) {
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index];
      if (message.role === "assistant" && message.compactionLayer === "checkpoint" && message.deleted !== true) {
        start = index;
        break;
      }
    }
  }
  return messages.slice(start).filter((message) => shouldShowMessageInSession(message, filters));
}

export function shouldShowThinkingInSession(message: DebugMessage, filters?: VisibilityFilters): boolean {
  return hasThinking(message) && !filters?.hideThinking;
}

export function hasThinking(message: DebugMessage): boolean {
  return sessionThinkingContent(message).length > 0;
}

export function sessionThinkingContent(message: DebugMessage): string {
  for (const key of ["thinking", "reasoning_content", "reasoning", "reason"] as const) {
    const content = formatThinkingValue(message[key]);
    if (content) return content;
  }
  return "";
}

function formatThinkingValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.length > 0 ? JSON.stringify(value, null, 2) : "";
  if (typeof value === "object") return Object.keys(value).length > 0 ? JSON.stringify(value, null, 2) : "";
  return String(value);
}
