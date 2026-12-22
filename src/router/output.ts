/**
 * router 目录允许向外暴露的公开边界。
 */

export { getOrCreateSession, switchSession } from "./data-index";
export { MessageQueue, isRecalled } from "./message-queue";
export type { QueuedMessage } from "./message-queue";
export { createTrigger, triggerConfig } from "./trigger/output";
export type { AgentTriggerConfig } from "./trigger/output";
export { messageRouter } from "./message-router";
export { handleRecall } from "./recall";
export {
  buildSessionMessageMeta,
  messageMetaContains,
  resolveSessionByMessageId,
} from "./message-meta";
export type { SessionMessageMeta } from "./message-meta";
export {
  getUserRouteMode,
  setUserRouteMode,
  getCodexRouteState,
  updateCodexRouteState,
  clearRouteModeForTest,
} from "./mode-state";
export type { RouteMode, CodexRouteState } from "./mode-state";
