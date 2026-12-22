/**
 * Agent 模型参数配置。
 */

import { parseBoolean, parseNumber } from "./parsers";
import type { AgentModelConfig, AgentThinkMode, AttentionBlockConfig, ContextCompactionThresholds } from "./types";

function parseAgentThinkMode(value: string | undefined): AgentThinkMode {
  if (value === "thinking_medium" || value === "thinking" || value === "thinking_max") return value;
  return "non-thinking";
}

function buildAgentModelConfig(
  prefix: "MAIN" | "TOPIC" | "EXEC",
  fallback: AgentModelConfig
): AgentModelConfig {
  return {
    model: process.env[`${prefix}_MODEL`] || fallback.model,
    temperature: parseNumber(process.env[`${prefix}_TEMPERATURE`], fallback.temperature),
    maxTokens: parseNumber(process.env[`${prefix}_MAX_TOKENS`], fallback.maxTokens),
    maxIterations: parseNumber(process.env[`${prefix}_MAX_ITERATIONS`], fallback.maxIterations),
  };
}

export const defaultAgentModelConfig: AgentModelConfig = {
  model: process.env.DEEPSEEK_MODEL || "gpt-6-sol",
  temperature: parseNumber(process.env.AGENT_TEMPERATURE, 0.3),
  maxTokens: parseNumber(process.env.AGENT_MAX_TOKENS, 1024),
  maxIterations: parseNumber(process.env.AGENT_MAX_ITERATIONS, 5),
};

function buildAttentionBlockConfig(): AttentionBlockConfig {
  return {
    tree: parseBoolean(process.env.AGENT_ATTENTION_TREE_ENABLED, true),
    time: parseBoolean(process.env.AGENT_ATTENTION_TIME_ENABLED, true),
    topics: parseBoolean(process.env.AGENT_ATTENTION_TOPICS_ENABLED, true),
    groupChat: parseBoolean(process.env.AGENT_ATTENTION_GROUP_CHAT_ENABLED, true),
  };
}

const contextCompactionConfig: ContextCompactionThresholds = {
  main: {
    layer1Threshold: parseNumber(process.env.AGENT_MAIN_COMPACTION_LAYER1_THRESHOLD, 8_000),
    layer2Threshold: parseNumber(process.env.AGENT_MAIN_COMPACTION_LAYER2_THRESHOLD, 16_000),
    layer3Threshold: parseNumber(process.env.AGENT_MAIN_COMPACTION_LAYER3_THRESHOLD, 24_000),
    checkpointThreshold: parseNumber(process.env.AGENT_MAIN_COMPACTION_CHECKPOINT_THRESHOLD, 32_000),
    checkpointIdleSeconds: parseNumber(process.env.AGENT_MAIN_COMPACTION_CHECKPOINT_IDLE_SECONDS, 60),
    checkpointMaxChars: parseNumber(process.env.AGENT_MAIN_COMPACTION_CHECKPOINT_MAX_CHARS, 1200),
    cooldownSeconds: parseNumber(process.env.AGENT_MAIN_COMPACTION_COOLDOWN_SECONDS, 900),
  },
  topic: {
    layer1Threshold: parseNumber(process.env.AGENT_TOPIC_COMPACTION_LAYER1_THRESHOLD, 4_000),
    layer2Threshold: parseNumber(process.env.AGENT_TOPIC_COMPACTION_LAYER2_THRESHOLD, 8_000),
    layer3Threshold: parseNumber(process.env.AGENT_TOPIC_COMPACTION_LAYER3_THRESHOLD, 12_000),
    layer4Threshold: parseNumber(process.env.AGENT_TOPIC_COMPACTION_LAYER4_THRESHOLD, 16_000),
    checkpointThreshold: parseNumber(process.env.AGENT_TOPIC_COMPACTION_CHECKPOINT_THRESHOLD, 20_000),
    checkpointIdleSeconds: parseNumber(process.env.AGENT_TOPIC_COMPACTION_CHECKPOINT_IDLE_SECONDS, 60),
    checkpointMaxChars: parseNumber(process.env.AGENT_TOPIC_COMPACTION_CHECKPOINT_MAX_CHARS, 1200),
    cooldownSeconds: parseNumber(process.env.AGENT_TOPIC_COMPACTION_COOLDOWN_SECONDS, 900),
  },
};

export const agentConfig = {
  requestRetries: Math.max(0, Math.floor(parseNumber(process.env.AGENT_REQUEST_RETRIES, 2))),
  retryDelayMs: Math.max(0, parseNumber(process.env.AGENT_RETRY_DELAY_MS, 500)),
  maxIterations: defaultAgentModelConfig.maxIterations,
  thinkMode: parseAgentThinkMode(process.env.AGENT_THINK_MODE),
  maxToolResultChars: parseNumber(process.env.AGENT_TOOL_RESULT_MAX_CHARS, 1500),
  temperature: defaultAgentModelConfig.temperature,
  maxTokens: defaultAgentModelConfig.maxTokens,
  attentionBlocks: buildAttentionBlockConfig(),
  attentionReinjectIdleSeconds: parseNumber(process.env.AGENT_ATTENTION_REINJECT_IDLE_SECONDS, 540),
  topicAttentionFullCount: parseNumber(process.env.AGENT_TOPIC_ATTENTION_FULL_COUNT, 5),
  topicAttentionTitleCount: parseNumber(process.env.AGENT_TOPIC_ATTENTION_TITLE_COUNT, 20),
  topicContextMaxSessions: parseNumber(process.env.AGENT_TOPIC_CONTEXT_MAX_SESSIONS, 10),
  topicContextMaxSegments: parseNumber(process.env.AGENT_TOPIC_CONTEXT_MAX_SEGMENTS, 20),
  transactionEventMaxKeep: parseNumber(process.env.AGENT_TRANSACTION_EVENT_MAX_KEEP, 20),
  recalledIdTtlSeconds: parseNumber(process.env.AGENT_RECALLED_ID_TTL_SECONDS, 300),
  contextCompaction: contextCompactionConfig,
};

export const mainAgentConfig = buildAgentModelConfig("MAIN", defaultAgentModelConfig);

export const topicAgentConfig = buildAgentModelConfig("TOPIC", defaultAgentModelConfig);

export const execAgentConfig = buildAgentModelConfig("EXEC", {
  ...defaultAgentModelConfig,
  maxIterations: parseNumber(process.env.AGENT_MAX_ITERATIONS, 8),
});
