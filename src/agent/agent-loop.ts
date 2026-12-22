// 通用推理循环，使用本轮会话视图执行模型请求和工具调用。

import OpenAI from "openai";
import path from "path";
import { getLlmClient } from "./llm-client";
import { toolRegistry, ToolDefinition } from "./tool-registry";
import { qaFallback } from "./qa-fallback";
import { config } from "../config/output";
import { logger } from "../utils/logger";
import { getCache, openRunSession } from "./session/output";
import { StoredMessage } from "./session/utils/types";
import { isRecalled } from "../router/message-queue";
import { AttentionRuntimeContext, buildAttention, groupChatAttentionText, shouldReplaceAttention, shouldReplaceDependentAttention, timeContext } from "./attention/output";
import { emitTransactionEvent } from "./transaction-event/output";
import { addDebugTraceEvent, createDebugTrace, finishDebugTrace } from "../debug-panel/output";
import { recordTokenUsage } from "./token-usage";
import { readMemorySnapshot } from "../tools/memory_tools/output";
import {
  buildAttentionSystemContent,
  buildMemorySystemContent,
} from "../prompt";
import { FALLBACK_ALL_DONE, FALLBACK_EMPTY_REPLY, TOOL_PROGRESS_MESSAGES } from "../messages";

export type ProgressCallback = (toolName: string, description: string) => void | Promise<void>;

export async function agentLoop(
  sessionId: string,
  userId: string,
  text: string,
  onProgress?: ProgressCallback,
  opts?: {
    systemPrompt?: string;
    tools?: ToolDefinition[];
    allowedTools?: "all" | readonly string[];
    requestText?: string;
    session?: ReturnType<typeof openRunSession>;
    silentTool?: string;
    singleRound?: boolean;
    precedingUserMessage?: string;
    onReplyComplete?: () => void;
    onSilent?: () => void;
    deferReply?: (commit: (messageId: number) => void) => void;
    executeTool?: (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
    maxIterations?: number;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    actor?: "main-agent" | "topic-agent" | "exec-agent" | string;
    mainSessionId?: string;
    persistToolCalls?: boolean;
    storageDir?: string;
    messageId?: number;
    attentionContext?: AttentionRuntimeContext;
    /** Abort current agent run on recall. */
    signal?: AbortSignal;
  }
): Promise<string> {
  const client = getLlmClient();
  const maxIterations = opts?.maxIterations ?? config.agent.maxIterations;
  const tools = opts?.tools ?? toolRegistry.getDefinitions();
  const allowed = opts?.allowedTools ?? "all";
  const canExecute = (name: string) => (allowed === "all" || allowed.includes(name))
    && tools.some(tool => tool.function.name === name);
  const signal = opts?.signal;
  const execute = opts?.executeTool ?? ((name, args) => toolRegistry.execute(name, args, userId));

  const baseDir = opts?.storageDir;
  const actor = opts?.actor ?? "agent";
  const mainSessionId = opts?.mainSessionId ?? mainSessionIdOf(sessionId);

  const session = opts?.session ?? openRunSession(sessionId, userId, baseDir);
  emitTransactionEvent({
    type: "agent.started",
    actor,
    userId,
    sessionId,
    mainSessionId,
  });

  /** 撤回或中断时通过本轮视图回滚。 */
  function checkRecalled(): boolean {
    const recalled = opts?.messageId !== undefined && isRecalled(opts.messageId, userId);
    if (signal?.aborted || recalled) {
      if (opts?.messageId !== undefined) session.recall(opts.messageId);
      return true;
    }
    return false;
  }

  if (checkRecalled()) return "";
  const history = session.history;
  const activeAttention = latestActiveAttention(history);
  // 旧会话即使仍在缓存窗口内，也要在首次复用前替换含事务摘要的注意力消息。
  const legacyAttention = activeAttention?.content?.includes("最近后台事务事件（");
  const shouldRefresh = legacyAttention || (sessionId === mainSessionId
    ? shouldReplaceAttention(
        !!activeAttention,
        previousModelResponseAt(history),
        Date.now(),
        config.agent.attentionReinjectIdleSeconds
      )
    : shouldRefreshChildAttention(activeAttention, mainSessionId, baseDir));
  if (shouldRefresh) {
    const attentionText = buildAttention(userId, sessionId);
    if (attentionText || activeAttention) session.attention(buildAttentionSystemContent(attentionText));
  }
  const messages = session.messages(opts?.systemPrompt);
  const baseSystemContent = String(messages[0].content ?? "");
  // 连续私聊可能跨分钟或跨日。仅为本轮补充时间，保留原有上下文缓存。
  if (actor === "main-agent" && !shouldRefresh && !opts?.silentTool && config.agent.attentionBlocks.time) {
    const clock = timeContext();
    if (!activeAttention?.content?.includes(clock)) {
      messages.push({ role: "system", content: buildAttentionSystemContent(clock) });
    }
  }
  if (config.agent.attentionBlocks.groupChat && opts?.attentionContext?.platformMessage) {
    const groupChatText = groupChatAttentionText(opts.attentionContext.platformMessage);
    if (groupChatText) messages.push({ role: "system", content: buildAttentionSystemContent(groupChatText) });
  }
  if (opts?.precedingUserMessage) {
    const preceding = { role: "user" as const, content: opts.precedingUserMessage };
    messages.push(preceding);
    session.append(preceding);
  }
  // 历史保留事件前缀，临时权限与审阅说明只随本轮用户消息提交。
  const input: StoredMessage = { role: "user", content: text,
    message_id: opts?.messageId === undefined ? undefined : String(opts.messageId) };
  messages.push({ role: "user", content: opts?.requestText ?? text });
  session.append(input);
  const finishSilent = () => {
    opts?.onSilent?.();
    opts?.onReplyComplete?.();
    emitTransactionEvent({ type: "agent.completed", actor, userId, sessionId, mainSessionId, reply: "" });
    return "";
  };

  if (checkRecalled()) return "";

  for (let i = 0; i < maxIterations; i++) {
    // 每轮从磁盘重读，确保记忆刚被工具修订后下一次模型请求立即看到新版。
    const memoryContent = buildMemorySystemContent(readMemorySnapshot(userId), actor === "topic-agent", actor === "main-agent");
    messages[0].content = [baseSystemContent, memoryContent].filter(Boolean).join("\n\n");
    logger.debug(`Agent loop round ${i + 1}/${maxIterations}`, { userId });

    let response: OpenAI.Chat.Completions.ChatCompletion;
    const model = opts?.model ?? config.deepseek.model;
    const temperature = opts?.temperature ?? config.agent.temperature;
    const maxTokens = opts?.maxTokens ?? config.agent.maxTokens;
    let traceId: ReturnType<typeof createDebugTrace>;
    // 只重试本轮推理，已执行的工具及其结果留在 messages 中。
    const retries = actor === "main-agent" && !opts?.singleRound ? config.agent.requestRetries : 0;
    for (let attempt = 0; ; attempt++) {
      if (checkRecalled()) return "";
      traceId = createDebugTrace({
        actor,
        userId,
        sessionId,
        mainSessionId,
        round: i + 1,
        model,
        params: {
          temperature,
          max_tokens: maxTokens,
          tool_choice: "auto",
          think: thinkParams(),
        },
        messages: structuredCloneSafe(messages),
        tools: structuredCloneSafe(tools),
      });

      try {
        response = await client.chat.completions.create({
          model,
          messages: messages as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
          ...(tools.length ? { tools, tool_choice: "auto" } : {}),
          temperature,
          max_tokens: maxTokens,
          ...thinkParams(),
        } as any, opts?.singleRound ? { maxRetries: 0, timeout: 45000, signal }
          : actor === "main-agent" ? { maxRetries: 0, signal } : signal ? { signal } : undefined);
        break;
      } catch (err) {
        if (actor === "main-agent" || opts?.singleRound || opts?.silentTool) {
          finishDebugTrace(traceId, { status: "failed", error: String(err) });
          if (checkRecalled()) return "";
          const status = (err as { status?: number } | null)?.status;
          if (attempt < retries && (!status || status >= 500 || [408, 409, 429].includes(status))) {
            logger.warn("模型请求失败，重试当前轮次", { userId, round: i + 1, retry: attempt + 1 });
            await new Promise(resolve => setTimeout(resolve, config.agent.retryDelayMs * 2 ** attempt));
            continue;
          }
          throw err;
        }
        if (checkRecalled()) {
          finishDebugTrace(traceId, { status: "failed", error: "aborted" });
          return "";
        }
        logger.error(`API 调用失败 (round ${i + 1})`, { error: String(err) });
        finishDebugTrace(traceId, { status: "failed", error: String(err) });
        return qaFallback(text, session.messages());
      }
    }
    finishDebugTrace(traceId, {
      status: "completed",
      response: structuredCloneSafe(response),
      finishReason: response.choices[0]?.finish_reason ?? null,
      usage: response.usage,
    });
    recordTokenUsage({
      userId,
      mainSessionId,
      actor,
      usage: response.usage,
    });

    const choice = response.choices[0];
    if (!choice) {
      if (actor === "main-agent" || opts?.singleRound || opts?.silentTool) throw new Error("Missing model response");
      logger.warn("AI 响应为空", { userId });
      finishDebugTrace(traceId, { status: "failed", error: "AI 响应为空" });
      return qaFallback(text, session.messages());
    }

    const msg = choice.message;
    // 静默工具不产生正文，也不把伴随的模型文本写入会话。
    const silentTool = opts?.silentTool;
    if (silentTool && msg.tool_calls?.length === 1 && msg.tool_calls[0].function.name === silentTool
      && canExecute(silentTool)) {
      if (checkRecalled()) return "";
      return finishSilent();
    }

    // Return final reply when no tool call is requested.
    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      if (checkRecalled()) return "";
      if (actor === "main-agent" || silentTool) {
        if (choice.finish_reason !== "stop") throw new Error("Incomplete model response");
        if (!msg.content?.trim()) throw new Error("Empty response without stay_silent");
      }
      const reply = msg.content || FALLBACK_EMPTY_REPLY;
      if (opts?.persistToolCalls !== false) {
        const finalMsg = {
          ...msg,
          role: "assistant",
          content: reply,
          usage: structuredCloneSafe(response.usage || {}),
          finish_reason: choice.finish_reason ?? null,
          model,
        } as unknown as StoredMessage;
        if (opts?.deferReply) opts.deferReply(id => session.append({ ...finalMsg, message_id: String(id) }));
        else session.append(finalMsg);
      }
      emitTransactionEvent({
        type: "agent.completed",
        actor,
        userId,
        sessionId,
        mainSessionId,
        reply,
      });
      if (msg.content && choice.finish_reason === "stop") opts?.onReplyComplete?.();
      return reply;
    }

    // 按调用顺序记录工具请求及结果。
    if (checkRecalled()) return "";
    logger.debug(`AI requested ${msg.tool_calls.length} tool calls`, {
      userId,
      tools: msg.tool_calls.map((t) => t.function.name),
    });

    if (opts?.persistToolCalls !== false) {
      const tcMsg = {
        ...msg,
        role: "assistant",
        usage: structuredCloneSafe(response.usage || {}),
        finish_reason: choice.finish_reason ?? null,
        model,
      } as unknown as StoredMessage;
      session.append(tcMsg);
    }
    messages.push({ ...msg, role: "assistant" } as unknown as StoredMessage);

    let toolFailed = false;
    for (const tc of msg.tool_calls) {
      const toolName = tc.function.name;
      let args: Record<string, unknown> = {};
      let toolResult: unknown;

      try {
        args = JSON.parse(tc.function.arguments || "{}");
        if (!canExecute(toolName)) throw new Error("Tool unavailable in this turn");
        emitTransactionEvent({
          type: "tool.started",
          actor,
          userId,
          sessionId,
          mainSessionId,
          toolName,
          args,
        });
        addDebugTraceEvent(traceId, "tool.started", { toolName, args });

        const progressText = TOOL_PROGRESS_MESSAGES[toolName];
        if (checkRecalled()) return "";
        if (onProgress && progressText) {
          const detail = args.query || args.title || args.titleOrId || "";
          await onProgress(toolName, detail ? `${progressText} ${detail}` : progressText);
        }
        if (checkRecalled()) return "";

        if (toolName === silentTool) throw new Error("Call the silence tool alone after other tools");
        toolResult = await execute(toolName, args, signal);
        if (toolResult && typeof toolResult === "object" && "success" in toolResult && toolResult.success === false) toolFailed = true;
        if (checkRecalled()) return "";
        emitTransactionEvent({
          type: "tool.completed",
          actor,
          userId,
          sessionId,
          mainSessionId,
          toolName,
          args,
          result: toolResult,
        });
        addDebugTraceEvent(traceId, "tool.completed", { toolName, args, result: toolResult });
      } catch (err) {
        toolFailed = true;
        toolResult = { error: `tool call failed: ${String(err)}` };
        logger.warn(`tool ${toolName} execution failed`, { error: String(err) });
        emitTransactionEvent({
          type: "tool.failed",
          actor,
          userId,
          sessionId,
          mainSessionId,
          toolName,
          args,
          error: String(err),
          result: toolResult,
        });
        addDebugTraceEvent(traceId, "tool.failed", { toolName, args, error: String(err), result: toolResult });
      }

      if (opts?.persistToolCalls !== false) {
        const toolMsg: StoredMessage = {
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(toolResult).slice(0, config.agent.maxToolResultChars),
        };
        session.append(toolMsg);
        messages.push(toolMsg);
      } else {
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(toolResult).slice(0, config.agent.maxToolResultChars),
        });
      }
    }
    if (opts?.singleRound) {
      if (toolFailed) throw new Error("Single-round tool execution failed");
      throw new Error("Single round ended without reply or stay_silent");
    }
  }

  // Return fallback after max iterations.
  logger.warn(`Agent loop reached max iterations ${maxIterations}`, { userId });
  emitTransactionEvent({
    type: "agent.failed",
    actor,
    userId,
    sessionId,
    mainSessionId,
    error: `max_iterations:${maxIterations}`,
  });
  if (actor === "main-agent" || opts?.silentTool) throw new Error("Agent reached iteration limit");
  return FALLBACK_ALL_DONE;
}

function latestActiveAttention(history: StoredMessage[]): StoredMessage | undefined {
  return [...history].reverse().find((message) => message.attention === true && message.deleted !== true);
}

function previousModelResponseAt(history: StoredMessage[]): number | undefined {
  return [...history].reverse().find((message) => message.role === "assistant" && typeof message.timestamp === "number")?.timestamp;
}

/** 子 Agent 追随主 Agent 的刷新代次，避免稀疏调用错过一次用户长间隔。 */
function shouldRefreshChildAttention(activeAttention: StoredMessage | undefined, mainSessionId: string, baseDir?: string): boolean {
  const mainBaseDir = baseDir ? path.join(path.dirname(baseDir), "main") : undefined;
  const mainAttention = latestActiveAttention(getCache(mainSessionId, mainBaseDir));
  return shouldReplaceDependentAttention(activeAttention?.timestamp, mainAttention?.timestamp);
}

function mainSessionIdOf(sessionId: string): string {
  return sessionId.replace(/_(topic|exec)$/, "");
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 根据配置生成推理参数。 */
function thinkParams(): Record<string, unknown> {
  const mode = config.agent.thinkMode;
  if (mode === "non-thinking") return { thinking: { type: "disabled" } };
  return {
    thinking: { type: "enabled" },
    reasoning_effort: mode === "thinking_max" ? "max" : mode === "thinking_medium" ? "medium" : "high",
  };
}


