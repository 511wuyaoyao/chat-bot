/**
 * Codex 专控路由分支：独立于 agent/session 与 topic-agent，后续对接外部 codex app-server 驱动。
 */

import type { ProgressCallback } from "../../../agent/agent-loop";
import { ROUTER_MODE_MESSAGES } from "../../../messages";
import type { InternalMessage } from "../../../platform/output";
import { getCodexRouteState } from "../../mode-state";

export interface CodexRouteParams {
  sessionId: string;
  userId: string;
  userPrompt: string;
  msg: InternalMessage;
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
}

export interface CodexRouteResult {
  reply: string | null;
  onReplySent?: (messageId: number | null) => void;
}

/** 处理 Codex 专控模式下的用户消息。 */
export async function routeCodexMessage(params: CodexRouteParams): Promise<CodexRouteResult> {
  const state = getCodexRouteState(params.userId);
  return {
    reply: ROUTER_MODE_MESSAGES.codexNotConnected(state.cwd, state.threadId),
  };
}
