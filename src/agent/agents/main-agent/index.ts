/**
 * 主 Agent（Chat Agent）
 * 只做一件事：拿到对话 → 调工具 → 返回回复
 * 对 topic-agent / exec-agent 完全无感
 * 上下文存储在 session/{sessionId}/main/
 */

import path from "path";
import { agentLoop } from "../../agent-loop";
import { AttentionRuntimeContext } from "../../attention";
import { getMainTools, executeMainTool } from "./tools";
import { buildPromptMain, buildTriggerMessage, STAY_SILENT } from "../../../prompt/output";
import { latestAssistantUsageSince, openRunSession } from "../../session/output";
import { maybeCompactContext, scheduleCheckpointCompaction } from "../../session/context-manager";
import { config } from "../../../config/output";

const DATA_ROOT = path.resolve(process.cwd(), "data");

export interface AgentRunOptions {
  forceSilent?: boolean;
  readContext: boolean;
  writeContext: boolean;
  invokeAgent: boolean;
  tools: "all" | readonly string[];
  multiTurn: boolean;
}

export interface AgentRunInput {
  messageId?: number;
  attentionContext?: AttentionRuntimeContext;
  signal?: AbortSignal;
  prepared?: {
    instruction?: string;
    executeTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
  };
  preceding?: { text: string; claim(): (() => void) | undefined; acknowledge(): void };
}

export type AgentResult =
  | { type: "reply"; content: string; confirm: (messageId: number) => void }
  | { type: "silent" }
  | { type: "context_only" }
  | { type: "cancelled" }
  | { type: "failed"; error: string };

export async function mainAgent(
  sessionId: string, userId: string, text: string, trigger?: AgentRunOptions, input: AgentRunInput = {},
): Promise<AgentResult> {
  if (input.signal?.aborted) return { type: "cancelled" };
  try {
    return await runMain(sessionId, userId, text, trigger, input);
  } catch (error) {
    return input.signal?.aborted ? { type: "cancelled" } : { type: "failed", error: String(error) };
  }
}

async function runMain(
  sessionId: string,
  userId: string,
  text: string,
  trigger?: AgentRunOptions,
  input: AgentRunInput = {},
): Promise<AgentResult> {
  const { messageId, attentionContext, signal } = input;
  const options: AgentRunOptions = trigger ?? {
    readContext: true, writeContext: true, invokeAgent: true, tools: "all", multiTurn: true,
  };
  const storageDir = path.join(DATA_ROOT, userId, "session", sessionId, "main");
  const startedAt = Date.now();
  const session = openRunSession(sessionId, userId, storageDir, options);

  const prepared = input.prepared;
  const userText = trigger ? buildTriggerMessage(text, trigger.forceSilent) : text;
  if (options.forceSilent || !options.invokeAgent) {
    if (!signal?.aborted) session.append({ role: "user", content: userText, message_id: messageId?.toString() });
    return { type: "context_only" };
  }
  const businessTools = getMainTools();
  const tools = [...businessTools, STAY_SILENT];
  const allowed = !trigger ? businessTools.map(tool => tool.function.name)
    : trigger.tools === "all" ? "all"
    : [...new Set([...trigger.tools, STAY_SILENT.function.name])];
  const pending = options.readContext && options.writeContext && !prepared ? input.preceding : undefined;
  const release = pending?.claim();
  let commit: ((id: number) => void) | undefined;
  let silent = false;
  const reply = await agentLoop(sessionId, userId, userText, undefined, {
    session,
    deferReply: save => { commit = save; },
    onSilent: () => { silent = true; },
    silentTool: trigger ? STAY_SILENT.function.name : undefined,
    singleRound: !options.multiTurn,
    precedingUserMessage: release ? pending?.text : undefined,
    onReplyComplete: release ? pending?.acknowledge : undefined,
    systemPrompt: buildPromptMain(tools),
    requestText: trigger ? buildTriggerMessage(text, false, allowed, prepared?.instruction) : undefined,
    allowedTools: allowed,
    tools,
    executeTool: async (name, args, toolSignal) => {
      if (prepared?.executeTool) return prepared.executeTool(name, args);
      return executeMainTool(name, args, userId, sessionId, undefined, toolSignal);
    },
    actor: "main-agent",
    mainSessionId: sessionId,
    storageDir,
    maxIterations: options.multiTurn ? config.main.maxIterations : 1,
    model: config.main.model,
    temperature: config.main.temperature,
    maxTokens: config.main.maxTokens,
    messageId,
    attentionContext,
    signal,
  }).finally(release);

  if (signal?.aborted) return { type: "cancelled" };
  if (silent) return { type: "silent" };
  if (!reply || !commit) return { type: "cancelled" };
  return {
    type: "reply", content: reply,
    confirm(id) {
      if (!commit) return;
      const save = commit;
      commit = undefined;
      save(id);
      if (!options.writeContext || !options.readContext || prepared) return;
      const usage = latestAssistantUsageSince(sessionId, startedAt, storageDir);
      if (!usage) return;
      const context = { sessionId, actor: "main-agent" as const, usage, baseDir: storageDir };
      maybeCompactContext(context);
      scheduleCheckpointCompaction(context);
    },
  };
}

