/**
 * 最高层模型 checkpoint 压缩：空闲后生成摘要并插入开始压缩节点之后。
 */

import OpenAI from "openai";
import { getLlmClient } from "../../llm-client";
import { config } from "../../../config/output";
import { buildCheckpointCompactionPrompt } from "../../../prompt";
import { logger } from "../../../utils/logger";
import { nowMs } from "../../../utils/time-utils";
import { getCache, mutateContext } from "../set";
import type { StoredMessage } from "../utils/types";
import {
  ContextCompactionActor,
  ContextCompactionReason,
  promptTokensOf,
} from "./common";

export interface CheckpointCompactionInput {
  sessionId: string;
  actor: string;
  usage: unknown;
  baseDir?: string;
}

export interface CheckpointCompactionScheduleResult {
  scheduled: boolean;
  actor?: ContextCompactionActor;
  reason: ContextCompactionReason | "already_pending" | "already_running";
  promptTokens: number;
}

export interface CheckpointModelRequest {
  model: string;
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
  temperature: number;
  max_tokens: number;
}

export type CheckpointModelRunner = (request: CheckpointModelRequest) => Promise<string>;

interface PendingCheckpoint {
  sessionId: string;
  actor: ContextCompactionActor;
  baseDir: string;
  promptTokens: number;
  timer: NodeJS.Timeout | null;
  running: boolean;
}

interface StartNode {
  id?: string;
  timestamp?: number;
  index: number;
}

const pendingCheckpoints = new Map<string, PendingCheckpoint>();
let checkpointModelRunner: CheckpointModelRunner = defaultCheckpointModelRunner;

export function scheduleCheckpointCompaction(input: CheckpointCompactionInput): CheckpointCompactionScheduleResult {
  const actor = normalizeActor(input.actor);
  const promptTokens = promptTokensOf(input.usage);
  if (!actor) return { scheduled: false, reason: "unsupported_actor", promptTokens };
  if (!input.baseDir) return { scheduled: false, actor, reason: "missing_base_dir", promptTokens };

  const checkpointConfig = checkpointConfigOf(actor);
  if (promptTokens < checkpointConfig.checkpointThreshold) {
    return { scheduled: false, actor, reason: "below_threshold", promptTokens };
  }

  const key = checkpointKey(input.baseDir, actor, input.sessionId);
  const existing = pendingCheckpoints.get(key);
  if (existing?.running) {
    return { scheduled: false, actor, reason: "already_running", promptTokens };
  }

  const pending: PendingCheckpoint = existing ?? {
    sessionId: input.sessionId,
    actor,
    baseDir: input.baseDir,
    promptTokens,
    timer: null,
    running: false,
  };
  pending.promptTokens = promptTokens;
  if (pending.timer) clearTimeout(pending.timer);

  const delayMs = Math.max(0, checkpointConfig.checkpointIdleSeconds) * 1000;
  pending.timer = setTimeout(() => {
    void runPendingCheckpoint(key);
  }, delayMs);
  pendingCheckpoints.set(key, pending);

  return {
    scheduled: true,
    actor,
    reason: existing ? "already_pending" : "compacted",
    promptTokens,
  };
}

export function setCheckpointModelRunnerForTest(runner: CheckpointModelRunner): void {
  checkpointModelRunner = runner;
}

export function clearCheckpointCompactionForTest(): void {
  for (const pending of pendingCheckpoints.values()) {
    if (pending.timer) clearTimeout(pending.timer);
  }
  pendingCheckpoints.clear();
  checkpointModelRunner = defaultCheckpointModelRunner;
}

async function runPendingCheckpoint(key: string): Promise<void> {
  const pending = pendingCheckpoints.get(key);
  if (!pending || pending.running) return;
  pending.timer = null;
  pending.running = true;

  const start = findStartNode(activeHistory(pending.sessionId, pending.baseDir));
  if (!start) {
    pendingCheckpoints.delete(key);
    return;
  }

  const history = historySinceLatestCheckpointThroughStart(
    activeHistory(pending.sessionId, pending.baseDir),
    start
  );
  if (history.length === 0) {
    pendingCheckpoints.delete(key);
    return;
  }

  try {
    const checkpointConfig = checkpointConfigOf(pending.actor);
    const content = limitChars(
      await checkpointModelRunner(buildModelRequest(pending.actor, history, checkpointConfig.checkpointMaxChars)),
      checkpointConfig.checkpointMaxChars
    );
    if (!content.trim()) {
      pendingCheckpoints.delete(key);
      return;
    }
    insertCheckpointAfterStart(pending, start, content);
  } catch (err) {
    logger.warn("最高层上下文 checkpoint 压缩失败", {
      sessionId: pending.sessionId,
      actor: pending.actor,
      error: String(err),
    });
  } finally {
    pendingCheckpoints.delete(key);
  }
}

function buildModelRequest(
  actor: ContextCompactionActor,
  history: StoredMessage[],
  maxChars: number
): CheckpointModelRequest {
  const modelConfig = actor === "main-agent" ? config.main : config.topic;
  return {
    model: modelConfig.model,
    temperature: 0.2,
    max_tokens: modelConfig.maxTokens,
    messages: [
      { role: "system", content: buildCheckpointCompactionPrompt(actor, maxChars) },
      {
        role: "user",
        content: [
          "请压缩以下上下文。只根据这些消息生成 checkpoint 摘要：",
          JSON.stringify(history.map(toCompactMessage), null, 2),
        ].join("\n"),
      },
    ],
  };
}

async function defaultCheckpointModelRunner(request: CheckpointModelRequest): Promise<string> {
  const client = getLlmClient();
  const response = await client.chat.completions.create(request);
  return response.choices[0]?.message?.content || "";
}

function insertCheckpointAfterStart(pending: PendingCheckpoint, start: StartNode, content: string): void {
  mutateContext(pending.sessionId, (messages) => {
    const index = findStartIndex(messages, start);
    if (index < 0) return false;
    if (messages.slice(index + 1).some((msg) => isCheckpoint(msg))) return false;

    const timestamp = nowMs();
    messages.splice(index + 1, 0, {
      role: "assistant",
      content,
      compactionLayer: "checkpoint",
      id: `${timestamp}_checkpoint`,
      timestamp,
    });
  }, pending.baseDir);
}

function activeHistory(sessionId: string, baseDir: string): StoredMessage[] {
  return getCache(sessionId, baseDir).filter((msg) => msg.deleted !== true && msg.attention !== true);
}

function findStartNode(messages: StoredMessage[]): StartNode | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (isCheckpoint(msg)) continue;
    return { id: msg.id, timestamp: msg.timestamp, index: i };
  }
  return null;
}

function historySinceLatestCheckpointThroughStart(messages: StoredMessage[], start: StartNode): StoredMessage[] {
  const startIndex = findStartIndex(messages, start);
  if (startIndex < 0) return [];
  let from = 0;
  for (let i = startIndex; i >= 0; i--) {
    if (!isCheckpoint(messages[i])) continue;
    from = i + 1;
    break;
  }
  return messages.slice(from, startIndex + 1);
}

function findStartIndex(messages: StoredMessage[], start: StartNode): number {
  if (start.id) {
    const byId = messages.findIndex((msg) => msg.id === start.id);
    if (byId >= 0) return byId;
  }
  if (start.timestamp !== undefined) {
    const byTimestamp = messages.findIndex((msg) => msg.timestamp === start.timestamp);
    if (byTimestamp >= 0) return byTimestamp;
  }
  return start.index < messages.length ? start.index : -1;
}

function toCompactMessage(msg: StoredMessage): Record<string, unknown> {
  return {
    role: msg.role,
    content: msg.content,
    topic: msg.topic,
    compactionHints: msg.compactionHints,
    finish_reason: msg.finish_reason,
    model: msg.model,
  };
}

function isCheckpoint(msg: StoredMessage): boolean {
  return msg.role === "assistant" && msg.compactionLayer === "checkpoint";
}

function limitChars(value: string, maxChars: number): string {
  const limit = Math.max(0, Math.floor(maxChars));
  const text = String(value ?? "").trim();
  return limit > 0 && text.length > limit ? text.slice(0, limit) : text;
}

function checkpointConfigOf(actor: ContextCompactionActor) {
  return actor === "main-agent"
    ? config.agent.contextCompaction.main
    : config.agent.contextCompaction.topic;
}

function checkpointKey(baseDir: string, actor: ContextCompactionActor, sessionId: string): string {
  return `${baseDir}::${actor}::${sessionId}`;
}

function normalizeActor(actor: string): ContextCompactionActor | null {
  if (actor === "main-agent" || actor === "topic-agent") return actor;
  return null;
}
