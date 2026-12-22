/**
 * 撤回处理 — router 层负责归档撤回日志，并按路由模式通知对应模块清理上下文。
 * message-queue 仅负责队列清理（移除 pending + 中断），调此函数完成存储层操作。
 */

import { set as archiveSet } from "./archive/set";
import { getUserRouteMode } from "./mode-state";
import { recallAssistantSession } from "./routes/output";

/**
 * 在处理原消息时记录路由，避免模式切换影响后续撤回。
 */
export function isAssistantRoute(userId: string): boolean {
  return getUserRouteMode(userId) === "assistant";
}

export function handleRecall(
  userId: string,
  sessionId: string,
  messageId: number,
  assistant = isAssistantRoute(userId)
): void {
  // 1) 归档撤回日志（所有模式共享）
  archiveSet(sessionId, {
    role: "system",
    content: `用户撤回消息 [id=${messageId}]`,
  });

  // 2) 仅个人管家模式需要清理 main/topic 的 session 上下文；Codex 专控不使用 session/
  if (assistant) {
    recallAssistantSession(userId, sessionId, messageId);
  }
}
