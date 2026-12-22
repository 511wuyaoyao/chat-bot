/**
 * config 目录允许向外暴露的公开边界。
 */

export { config, validateConfig } from "./index";
export type {
  AgentModelConfig,
  AgentThinkMode,
  ContextCompactionThresholds,
  LogLevel,
  PlatformAdapter,
  QQBotTransport,
  QQUserAccount,
  QQUserConfig,
} from "./types";
