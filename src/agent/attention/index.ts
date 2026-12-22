/**
 * 注意力层入口：组装长期记忆和本轮运行上下文。
 * 每个数据块都可以通过 config.agent.attentionBlocks 的开关单独关闭。
 * 本目录只负责生成最新内容；是否超过缓存窗口由 Agent 循环决定。
 */

import { config } from "../../config/output";
import { folderTreeContext } from "./folder_tree";
import { timeContext } from "./time";
import { topicQueueText } from "./topic_queue";
import { groupChatAttentionText, GroupChatAttentionInput } from "./group_chat";

export interface AttentionRuntimeContext {
  platformMessage?: GroupChatAttentionInput;
}

export function buildAttention(
  userId: string,
  sessionId?: string,
  runtimeContext?: AttentionRuntimeContext
): string {
  return collectAttention(userId, sessionId, runtimeContext);
}

/** 首次生成或距上次模型回复超过缓存窗口时替换；0 表示每轮替换。 */
export function shouldReplaceAttention(hasActiveAttention: boolean, previousResponseAt: number | undefined, now: number, thresholdSeconds: number): boolean {
  return !hasActiveAttention || thresholdSeconds <= 0 || previousResponseAt === undefined || now - previousResponseAt > thresholdSeconds * 1000;
}

/** 子 Agent 与主 Agent 的 attention 代次保持一致。 */
export function shouldReplaceDependentAttention(activeAt: number | undefined, mainAt: number | undefined): boolean {
  return activeAt === undefined || mainAt === undefined || mainAt > activeAt;
}

function collectAttention(
  userId: string,
  sessionId?: string,
  runtimeContext?: AttentionRuntimeContext
): string {
  const parts: string[] = [];
  const blocks = config.agent.attentionBlocks;

  if (blocks.tree) {
    const tree = folderTreeContext(userId);
    if (tree) parts.push(tree);
  }

  if (blocks.time) {
    const time = timeContext();
    if (time) parts.push(time);
  }

  if (sessionId && blocks.topics) {
    const topics = topicQueueText(userId, mainSessionIdOf(sessionId));
    if (topics) parts.push(topics);
  }

  if (blocks.groupChat && runtimeContext?.platformMessage) {
    const groupChat = groupChatAttentionText(runtimeContext.platformMessage);
    if (groupChat) parts.push(groupChat);
  }

  return parts.join("\n\n");
}

function mainSessionIdOf(sessionId: string): string {
  return sessionId.replace(/_(topic|exec)$/, "");
}
