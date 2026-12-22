/**
 * 项目配置类型定义。
 */

export type PlatformAdapter = "napcat" | "qqbot-official";
export type QQBotTransport = "websocket" | "webhook";
export type AgentThinkMode = "non-thinking" | "thinking_medium" | "thinking" | "thinking_max";
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface QQUserAccount {
  platform: PlatformAdapter;
  id: string;
  label?: string;
}

export interface QQUserConfig {
  id: string;
  name?: string;
  accounts: QQUserAccount[];
  primaryAccount: QQUserAccount;
  fields: Record<string, unknown>;
}

export type AgentModelConfig = {
  model: string;
  temperature: number;
  maxTokens: number;
  maxIterations: number;
};

/** attention 各数据块的注入开关。 */
export type AttentionBlockConfig = {
  /** 知识库目录树。 */
  tree: boolean;
  /** 当前时间。 */
  time: boolean;
  /** 话题队列。 */
  topics: boolean;
  /** 群聊上下文（仅群聊消息生效）。 */
  groupChat: boolean;
};

export type ContextCompactionThresholds = {
  main: {
    layer1Threshold: number;
    layer2Threshold: number;
    layer3Threshold: number;
    checkpointThreshold: number;
    checkpointIdleSeconds: number;
    checkpointMaxChars: number;
    cooldownSeconds: number;
  };
  topic: {
    layer1Threshold: number;
    layer2Threshold: number;
    layer3Threshold: number;
    layer4Threshold: number;
    checkpointThreshold: number;
    checkpointIdleSeconds: number;
    checkpointMaxChars: number;
    cooldownSeconds: number;
  };
};
