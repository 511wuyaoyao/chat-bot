/**
 * Debug 面板配置热更新与 env 文件写回管理。
 */

import fs from "fs";
import path from "path";
import { buildQQIdentityConfig, parseQQUsersJson } from "../../config/identity";
import { config, validateConfig } from "../../config/output";
import { FRONTEND_MESSAGES } from "../../messages";
import { parseBoolean, parseNumber, parseStringList } from "../../config/parsers";
import type {
  ConfigDraftValue as ConfigValue,
  ConfigFieldGroup,
  ConfigFieldSection,
  ConfigFieldType,
  DebugConfigField,
  DebugConfigGroup,
  DebugConfigPatchError,
  DebugConfigPatchResult,
  DebugConfigState,
} from "../contracts/output";
import { debugDetailCache } from "./detail-cache";
import { enforceDebugTraceLimits } from "./trace-store";

interface ConfigFieldDefinition {
  key: string;
  label: string;
  group: ConfigFieldGroup;
  section?: ConfigFieldSection;
  type: ConfigFieldType;
  envFile?: string | (() => string);
  editable: boolean;
  sensitive?: boolean;
  allowEmpty?: boolean;
  description?: string;
  min?: number;
  max?: number;
  getValue: () => ConfigValue;
  setValue?: (value: ConfigValue) => void;
  configured?: () => boolean;
  options?: Array<{ label: string; value: string }>;
  afterApply?: () => void;
}

const groups: DebugConfigGroup[] = [
  { id: "platform", label: "Platform" },
  { id: "platformNapcat", label: "NapCat" },
  { id: "platformQqbot", label: "QQBot Official" },
  { id: "access", label: "Access" },
  { id: "agent", label: "Agent" },
  { id: "model", label: "Model" },
  { id: "debug", label: "Debug Limits" },
  { id: "status", label: "Read-only Status" },
];

const configDescriptionByKey: Record<string, string> = {
  DEBUG_FRONTEND_HOT_RELOAD: FRONTEND_MESSAGES.hotReloadDescription,
  PLATFORM_ADAPTER: "当前启用的平台适配器。保存后会重建对应平台连接。",
  PORT: "本地 adapter HTTP 端口。保存后会重建当前平台 adapter。",
  WS_PING_INTERVAL_SECONDS: "WebSocket ping 间隔，单位秒。保存后会重建当前平台 adapter。",
  WS_PING_SUMMARY_MINUTES: "WebSocket 心跳统计日志折叠汇总间隔，单位分钟。保存后会重建当前平台 adapter。",
  HEARTBEAT_MINUTES: "业务消息心跳间隔，单位分钟；0 表示禁用。保存后会重启消息心跳。",
  HEARTBEAT_FAIL_THRESHOLD: "业务消息心跳连续失败告警阈值。保存后会重启消息心跳。",
  NAPCAT_BASE_URL: "NapCat / OneBot11 HTTP 地址。保存后会重建当前平台 adapter。",
  NAPCAT_RAW_EVENT_LOG_ENABLED: "是否打印 NapCat 原始事件。保存后会重建当前平台 adapter。",
  QQBOT_TRANSPORT: "QQ 官方 Bot 连接方式：websocket 主动连接网关，webhook 等待公网 HTTPS 回调。",
  QQBOT_APP_ID: "QQ 官方机器人 AppID。非密钥，保存后会重建 QQBot adapter。",
  QQBOT_API_BASE_URL: "QQ 官方 OpenAPI 基础地址。保存后会重建 QQBot client。",
  QQBOT_API_TIMEOUT_MS: "QQBot API 请求超时时间，单位毫秒。保存后会热重载 QQBot client。",
  QQBOT_WEBHOOK_PATH: "QQBot webhook 本地路径，仅 webhook transport 使用。保存后会重建 QQBot adapter。",
  QQBOT_RAW_EVENT_LOG_ENABLED: "是否打印 QQBot Gateway/Webhook 原始事件。保存后会重建 QQBot adapter。",
  QQ_USERS_JSON: "跨平台共享的用户身份配置；一个 person 可以绑定多个平台账号。",
  QQ_GROUP_WHITELIST: "允许机器人响应的群号列表，支持逗号或换行分隔。",
  QQ_ADMIN_IDS: "管理员账号 ID 列表，支持逗号或换行分隔。",
  ACTIVITY_RECORDER_GRACE_SECONDS: FRONTEND_MESSAGES.activityGraceHelp,
  ACTIVITY_RECORDER_MIN_MINUTES: FRONTEND_MESSAGES.activityMinHelp,
  QQ_ADMIN_NAME: "管理员展示名称，用于提示词和管理相关文案。",
  DEEPSEEK_MODEL: "通用聊天模型名称；main/topic/exec 未设置重载时继承此模型。",
  AGENT_THINK_MODE: "控制 OpenAI 兼容聊天调用的思考模式参数。",
  AGENT_MAX_ITERATIONS: "单次 Agent 循环最多可执行的迭代轮数。",
  AGENT_TEMPERATURE: "Agent 默认采样温度；越高回复越发散，越低越稳定。",
  AGENT_MAX_TOKENS: "Agent 默认回复最大 token 数。",
  AGENT_TOOL_RESULT_MAX_CHARS: "工具结果注入模型前保留的最大字符数。",
  AGENT_ATTENTION_TREE_ENABLED: "是否向 attention 注入知识库目录树。关闭后模型看不到长期记忆的目录结构，需要靠 get_tree / get_entry 主动查询。",
  AGENT_ATTENTION_TIME_ENABLED: "是否向 attention 注入当前时间。关闭后模型会失去时间感，明天、这周五这类相对日期会算错，日程与提醒场景请保持开启。",
  AGENT_ATTENTION_TOPICS_ENABLED: "是否向 attention 注入话题队列。关闭后模型不会主动看到正在追踪的话题，仍可通过 get_topic_context 主动查询。",
  AGENT_ATTENTION_GROUP_CHAT_ENABLED: "是否向 attention 注入群聊上下文（群号、发言人、管理员判定）。仅对群聊消息生效。",
  AGENT_ATTENTION_REINJECT_IDLE_SECONDS: FRONTEND_MESSAGES.attentionRefreshDescription,
  AGENT_TOPIC_ATTENTION_FULL_COUNT: "完整注入到 attention 的最新活跃 topic 数量。",
  AGENT_TOPIC_ATTENTION_TITLE_COUNT: "完整窗口之前，仅注入 topic 标题的活跃 topic 数量。",
  AGENT_TOPIC_CONTEXT_MAX_SESSIONS: "get_topic_context 默认最多读取的 main session 数量。",
  AGENT_TOPIC_CONTEXT_MAX_SEGMENTS: "get_topic_context 默认最多返回的历史对话段数量。",
  AGENT_TRANSACTION_EVENT_MAX_KEEP: "事务事件缓存最多保留的事件数量。",
  AGENT_RECALLED_ID_TTL_SECONDS: "撤回消息 ID 的短期防抖保留时间，单位秒；0 表示只处理当前队列/当前消息。",
  AGENT_MAIN_COMPACTION_LAYER1_THRESHOLD: "main-agent 第 1 层上下文压缩触发阈值，单位 prompt tokens。",
  AGENT_MAIN_COMPACTION_LAYER2_THRESHOLD: "main-agent 第 2 层上下文压缩触发阈值，单位 prompt tokens。",
  AGENT_MAIN_COMPACTION_LAYER3_THRESHOLD: "main-agent 第 3 层上下文压缩触发阈值，单位 prompt tokens；当前策略预留。",
  AGENT_MAIN_COMPACTION_CHECKPOINT_THRESHOLD: "main-agent 最高层模型 checkpoint 压缩触发阈值，单位 prompt tokens。",
  AGENT_MAIN_COMPACTION_CHECKPOINT_IDLE_SECONDS: "main-agent 达到最高层阈值后等待用户不继续对话的时间阈值，单位秒。",
  AGENT_MAIN_COMPACTION_CHECKPOINT_MAX_CHARS: "main-agent 最高层 checkpoint 摘要最大中文字符数。",
  AGENT_MAIN_COMPACTION_COOLDOWN_SECONDS: "main-agent 代码层上下文压缩冷却时间，单位秒。",
  AGENT_TOPIC_COMPACTION_LAYER1_THRESHOLD: "topic-agent 第 1 层上下文压缩触发阈值，单位 prompt tokens。",
  AGENT_TOPIC_COMPACTION_LAYER2_THRESHOLD: "topic-agent 第 2 层上下文压缩触发阈值，单位 prompt tokens。",
  AGENT_TOPIC_COMPACTION_LAYER3_THRESHOLD: "topic-agent 第 3 层上下文压缩触发阈值，单位 prompt tokens。",
  AGENT_TOPIC_COMPACTION_LAYER4_THRESHOLD: "topic-agent 第 4 层上下文压缩触发阈值，单位 prompt tokens；当前策略预留。",
  AGENT_TOPIC_COMPACTION_CHECKPOINT_THRESHOLD: "topic-agent 最高层模型 checkpoint 压缩触发阈值，单位 prompt tokens。",
  AGENT_TOPIC_COMPACTION_CHECKPOINT_IDLE_SECONDS: "topic-agent 达到最高层阈值后等待用户不继续对话的时间阈值，单位秒。",
  AGENT_TOPIC_COMPACTION_CHECKPOINT_MAX_CHARS: "topic-agent 最高层 checkpoint 摘要最大中文字符数。",
  AGENT_TOPIC_COMPACTION_COOLDOWN_SECONDS: "topic-agent 代码层上下文压缩冷却时间，单位秒。",
  MAIN_MODEL: "mainAgent 使用的模型名称。",
  MAIN_TEMPERATURE: "mainAgent 的采样温度。",
  MAIN_MAX_TOKENS: "mainAgent 单次回复最大 token 数。",
  MAIN_MAX_ITERATIONS: "mainAgent 单次循环最多迭代轮数。",
  TOPIC_MODEL: "topicAgent 使用的模型名称。",
  TOPIC_TEMPERATURE: "topicAgent 的采样温度。",
  TOPIC_MAX_TOKENS: "topicAgent 单次回复最大 token 数。",
  TOPIC_MAX_ITERATIONS: "topicAgent 单次循环最多迭代轮数。",
  EXEC_MODEL: "execAgent 使用的模型名称。",
  EXEC_TEMPERATURE: "execAgent 的采样温度。",
  EXEC_MAX_TOKENS: "execAgent 单次回复最大 token 数。",
  EXEC_MAX_ITERATIONS: "execAgent 单次循环最多迭代轮数。",
  DEBUG_TRACE_MAX_KEEP: "Debug trace 最多保留的条数，保存后会立即裁剪超限缓存。",
  LOG_LEVEL: "终端日志显示等级；文件日志仍通过统一 logger 写入。",
  DEBUG_TRACE_MAX_BYTES: "Debug trace 持久化文件最大字节数；0 表示不按字节限制。",
  DEBUG_DETAIL_CACHE_MAX_BYTES: "详情缓存最大字节数；0 表示不按字节限制。",
  DEEPSEEK_API_KEY: "DeepSeek API Key 配置状态；只显示 configured/missing，不展示明文。",
  TAVILY_API_KEY: "Tavily API Key 配置状态；只显示 configured/missing，不展示明文。",
  ARK_API_KEY: "Ark API Key 配置状态；只显示 configured/missing，不展示明文。",
  NAPCAT_TOKEN: "NapCat token 配置状态；只显示 configured/missing，不展示明文。",
  QQBOT_APP_SECRET: "QQBot AppSecret 配置状态；只显示 configured/missing，不展示明文。",
};

const envPath = (file: string): string => path.join("env", file);
const accessEnvFile = envPath(".env.access");

const platformEnvFile = (): string => {
  return config.platform.adapter === "qqbot-official" ? envPath(".env.platform.qqbot") : envPath(".env.platform.napcat");
};

const fieldRegistry: ConfigFieldDefinition[] = [
  {
    key: "PLATFORM_ADAPTER",
    label: "Active adapter",
    group: "platform",
    type: "select",
    envFile: envPath(".env"),
    editable: true,
    description: "Hot reloads the current platform transport after save.",
    options: [
      { label: "NapCat / OneBot11", value: "napcat" },
      { label: "QQ official bot", value: "qqbot-official" },
    ],
    getValue: () => config.platform.adapter,
    setValue: (value) => {
      config.platform.adapter = value === "qqbot-official" ? "qqbot-official" : "napcat";
    },
    afterApply: () => runPlatformReloadHooks(),
  },
  numberField("PORT", "Adapter HTTP port", "platform", 1, 65535, () => config.qq.port, (value) => {
    config.qq.port = value as number;
  }, platformEnvFile, () => runPlatformReloadHooks(), "本地 adapter HTTP 端口。保存后会重建当前平台 adapter。"),
  numberField("WS_PING_INTERVAL_SECONDS", "WebSocket ping interval (s)", "platform", 1, 3600, () => config.qq.wsPingIntervalSeconds, (value) => {
    config.qq.wsPingIntervalSeconds = value as number;
  }, platformEnvFile, () => runPlatformReloadHooks(), "WebSocket ping 间隔，单位秒。保存后会重建当前平台 adapter。"),
  numberField("WS_PING_SUMMARY_MINUTES", "WebSocket ping summary (min)", "platform", 1, 1440, () => config.qq.wsPingSummaryMinutes, (value) => {
    config.qq.wsPingSummaryMinutes = value as number;
  }, platformEnvFile, () => runPlatformReloadHooks(), "WebSocket 心跳统计日志折叠汇总间隔，单位分钟。保存后会重建当前平台 adapter。"),
  numberField("HEARTBEAT_MINUTES", "Message heartbeat interval (min)", "platform", 0, 1440, () => config.qq.heartbeatMinutes, (value) => {
    config.qq.heartbeatMinutes = value as number;
  }, platformEnvFile, () => runHeartbeatReloadHooks(), "业务消息心跳间隔，单位分钟；0 表示禁用。保存后会重启消息心跳。"),
  numberField("HEARTBEAT_FAIL_THRESHOLD", "Message heartbeat fail threshold", "platform", 1, 100, () => config.qq.heartbeatFailThreshold, (value) => {
    config.qq.heartbeatFailThreshold = value as number;
  }, platformEnvFile, () => runHeartbeatReloadHooks(), "业务消息心跳连续失败告警阈值。保存后会重启消息心跳。"),
  stringField("NAPCAT_BASE_URL", "NapCat base URL", "platformNapcat", () => config.qq.napcatBaseUrl, (value) => {
    config.qq.napcatBaseUrl = value as string;
  }, envPath(".env.platform.napcat"), "NapCat / OneBot11 HTTP endpoint. 保存后会重建当前平台 adapter。", () => runPlatformReloadHooks()),
  booleanField("NAPCAT_RAW_EVENT_LOG_ENABLED", "NapCat raw event log", "platformNapcat", () => config.qq.napcatRawEventLogEnabled, (value) => {
    config.qq.napcatRawEventLogEnabled = value as boolean;
  }, envPath(".env.platform.napcat"), "是否打印 NapCat 原始事件。保存后会重建当前平台 adapter。", () => runPlatformReloadHooks()),
  {
    key: "QQBOT_TRANSPORT",
    label: "QQBot transport",
    group: "platformQqbot",
    type: "select",
    envFile: envPath(".env.platform.qqbot"),
    editable: true,
    description: "websocket actively connects to QQ official Gateway; webhook waits for public HTTPS callbacks.",
    options: [
      { label: "WebSocket Gateway", value: "websocket" },
      { label: "Webhook callback", value: "webhook" },
    ],
    getValue: () => config.qq.qqbot.transport,
    setValue: (value) => {
      config.qq.qqbot.transport = value === "webhook" ? "webhook" : "websocket";
    },
    afterApply: () => runPlatformReloadHooks(),
  },
  stringField("QQBOT_APP_ID", "QQBot AppID", "platformQqbot", () => config.qq.qqbot.appId, (value) => {
    config.qq.qqbot.appId = value as string;
  }, envPath(".env.platform.qqbot"), "QQ 官方机器人 AppID。非密钥，保存后会重建 QQBot adapter。", () => runPlatformReloadHooks()),
  stringField("QQBOT_API_BASE_URL", "QQBot API base URL", "platformQqbot", () => config.qq.qqbot.apiBaseUrl, (value) => {
    config.qq.qqbot.apiBaseUrl = value as string;
  }, envPath(".env.platform.qqbot"), "QQ 官方 OpenAPI base URL。保存后会重建 QQBot client。", () => runPlatformReloadHooks()),
  numberField("QQBOT_API_TIMEOUT_MS", "QQBot API timeout (ms)", "platformQqbot", 1000, 3_600_000, () => config.qq.qqbot.apiTimeoutMs, (value) => {
    config.qq.qqbot.apiTimeoutMs = value as number;
  }, envPath(".env.platform.qqbot"), () => runPlatformReloadHooks(), "单位是毫秒。常用值：30000=30秒，60000=1分钟，120000=2分钟，3000000=50分钟。保存后会热重载 QQBot client。"),
  stringField("QQBOT_WEBHOOK_PATH", "QQBot webhook path", "platformQqbot", () => config.qq.qqbot.webhookPath, (value) => {
    config.qq.qqbot.webhookPath = value as string;
  }, envPath(".env.platform.qqbot"), "QQBot webhook 本地路径，仅 webhook transport 使用。保存后会重建 QQBot adapter。", () => runPlatformReloadHooks()),
  booleanField("QQBOT_RAW_EVENT_LOG_ENABLED", "QQBot raw event log", "platformQqbot", () => config.qq.qqbot.rawEventLogEnabled, (value) => {
    config.qq.qqbot.rawEventLogEnabled = value as boolean;
  }, envPath(".env.platform.qqbot"), "是否打印 QQBot Gateway/Webhook 原始事件。保存后会重建 QQBot adapter。", () => runPlatformReloadHooks()),
  jsonField("QQ_USERS_JSON", "Users", "access", () => usersJsonValue(), (value) => {
    applyUsersJson(String(value));
  }, accessEnvFile, "Shared identity model for every platform adapter. Each person can own multiple platform accounts and future fields.", () => runAccessReloadHooks()),
  stringListField("QQ_GROUP_WHITELIST", "Group whitelist", "access", () => config.qq.groupWhitelist, (value) => {
    config.qq.groupWhitelist = value as string[];
  }, accessEnvFile),
  stringListField("QQ_ADMIN_IDS", "Admin IDs", "access", () => config.qq.adminIds, (value) => {
    config.qq.adminIds = value as string[];
  }, accessEnvFile),
  numberField("ACTIVITY_RECORDER_MIN_MINUTES", FRONTEND_MESSAGES.activityMinLabel, "access", 1, 1440,
    () => config.activity.minMinutes, value => { config.activity.minMinutes = Number(value); }, accessEnvFile),
  numberField("ACTIVITY_RECORDER_GRACE_SECONDS", FRONTEND_MESSAGES.activityGraceLabel, "access", 0, 86400,
    () => config.activity.graceSeconds, value => { config.activity.graceSeconds = Number(value); },
    accessEnvFile),
  stringField("QQ_ADMIN_NAME", "Admin name", "access", () => config.qq.adminName, (value) => {
    config.qq.adminName = value as string;
  }, accessEnvFile),

  {
    key: "DEEPSEEK_MODEL",
    label: "Common model",
    group: "model",
    section: "modelCommon",
    type: "string",
    envFile: envPath(".env.agent"),
    editable: true,
    getValue: () => config.deepseek.model,
    setValue: (value) => {
      config.deepseek.model = String(value || "").trim() || "gpt-6-sol";
      syncInheritedModelOverrides();
    },
  },
  {
    key: "AGENT_THINK_MODE",
    label: "Think mode",
    group: "model",
    section: "modelCommon",
    type: "select",
    envFile: envPath(".env.agent"),
    editable: true,
    description: "Controls model thinking parameters for OpenAI-compatible chat calls.",
    options: [
      { label: "Disabled", value: "non-thinking" },
      { label: "Thinking medium", value: "thinking_medium" },
      { label: "Thinking high", value: "thinking" },
      { label: "Thinking max", value: "thinking_max" },
    ],
    getValue: () => config.agent.thinkMode,
    setValue: (value) => {
      config.agent.thinkMode = value === "thinking_medium" || value === "thinking" || value === "thinking_max" ? value : "non-thinking";
    },
  },
  numberField("AGENT_TEMPERATURE", "Temperature", "model", 0, 2, () => config.agent.temperature, (value) => {
    config.agent.temperature = value as number;
    syncInheritedModelOverrides();
  }, envPath(".env.agent"), undefined, undefined, "modelCommon"),
  numberField("AGENT_MAX_TOKENS", "Max tokens", "model", 1, 200000, () => config.agent.maxTokens, (value) => {
    config.agent.maxTokens = value as number;
    syncInheritedModelOverrides();
  }, envPath(".env.agent"), undefined, undefined, "modelCommon"),
  numberField("AGENT_MAX_ITERATIONS", "Max iterations", "model", 1, 50, () => config.agent.maxIterations, (value) => {
    config.agent.maxIterations = value as number;
    syncInheritedModelOverrides();
  }, envPath(".env.agent"), undefined, undefined, "modelCommon"),
  numberField("AGENT_TOOL_RESULT_MAX_CHARS", "Tool result max chars", "agent", 100, 200000, () => config.agent.maxToolResultChars, (value) => {
    config.agent.maxToolResultChars = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentTools"),
  attentionBlockField("AGENT_ATTENTION_TREE_ENABLED", "Attention tree block", () => config.agent.attentionBlocks.tree, (value) => {
    config.agent.attentionBlocks.tree = value as boolean;
  }),
  attentionBlockField("AGENT_ATTENTION_TIME_ENABLED", "Attention time block", () => config.agent.attentionBlocks.time, (value) => {
    config.agent.attentionBlocks.time = value as boolean;
  }),
  attentionBlockField("AGENT_ATTENTION_TOPICS_ENABLED", "Attention topics block", () => config.agent.attentionBlocks.topics, (value) => {
    config.agent.attentionBlocks.topics = value as boolean;
  }),
  attentionBlockField("AGENT_ATTENTION_GROUP_CHAT_ENABLED", "Attention group chat block", () => config.agent.attentionBlocks.groupChat, (value) => {
    config.agent.attentionBlocks.groupChat = value as boolean;
  }),
  attentionIdleField("AGENT_ATTENTION_REINJECT_IDLE_SECONDS", FRONTEND_MESSAGES.attentionRefreshLabel, () => config.agent.attentionReinjectIdleSeconds, (value) => {
    config.agent.attentionReinjectIdleSeconds = value as number;
  }),
  numberField("AGENT_TOPIC_ATTENTION_FULL_COUNT", "Topic attention full count", "agent", 0, 500, () => config.agent.topicAttentionFullCount, (value) => {
    config.agent.topicAttentionFullCount = value as number;
  }, envPath(".env.agent"), undefined, "完整注入到 attention 的最新活跃 topic 数量。", "agentTopicAttention"),
  numberField("AGENT_TOPIC_ATTENTION_TITLE_COUNT", "Topic attention title count", "agent", 0, 5000, () => config.agent.topicAttentionTitleCount, (value) => {
    config.agent.topicAttentionTitleCount = value as number;
  }, envPath(".env.agent"), undefined, "完整窗口之前，仅注入 topic 标题的活跃 topic 数量。", "agentTopicAttention"),
  numberField("AGENT_TOPIC_CONTEXT_MAX_SESSIONS", "Topic context max sessions", "agent", 0, 500, () => config.agent.topicContextMaxSessions, (value) => {
    config.agent.topicContextMaxSessions = value as number;
  }, envPath(".env.agent"), undefined, "get_topic_context 默认最多读取的 main session 数量。", "agentTopicContext"),
  numberField("AGENT_TOPIC_CONTEXT_MAX_SEGMENTS", "Topic context max segments", "agent", 0, 500, () => config.agent.topicContextMaxSegments, (value) => {
    config.agent.topicContextMaxSegments = value as number;
  }, envPath(".env.agent"), undefined, "get_topic_context 默认最多返回的历史对话段数量。", "agentTopicContext"),
  numberField("AGENT_TRANSACTION_EVENT_MAX_KEEP", "Transaction events max keep", "agent", 1, 500, () => config.agent.transactionEventMaxKeep, (value) => {
    config.agent.transactionEventMaxKeep = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentEvents"),
  numberField("AGENT_RECALLED_ID_TTL_SECONDS", "Recalled ID TTL (s)", "agent", 0, 86400, () => config.agent.recalledIdTtlSeconds, (value) => {
    config.agent.recalledIdTtlSeconds = value as number;
  }, envPath(".env.agent"), undefined, "撤回消息 ID 的短期防抖保留时间，单位秒；0 表示只处理当前队列/当前消息。", "agentEvents"),
  numberField("AGENT_MAIN_COMPACTION_LAYER1_THRESHOLD", "Main compaction L1 threshold", "agent", 0, 500000, () => config.agent.contextCompaction.main.layer1Threshold, (value) => {
    config.agent.contextCompaction.main.layer1Threshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_MAIN_COMPACTION_LAYER2_THRESHOLD", "Main compaction L2 threshold", "agent", 0, 500000, () => config.agent.contextCompaction.main.layer2Threshold, (value) => {
    config.agent.contextCompaction.main.layer2Threshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_MAIN_COMPACTION_LAYER3_THRESHOLD", "Main compaction L3 threshold", "agent", 0, 500000, () => config.agent.contextCompaction.main.layer3Threshold, (value) => {
    config.agent.contextCompaction.main.layer3Threshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_MAIN_COMPACTION_CHECKPOINT_THRESHOLD", "Main checkpoint threshold", "agent", 0, 500000, () => config.agent.contextCompaction.main.checkpointThreshold, (value) => {
    config.agent.contextCompaction.main.checkpointThreshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_MAIN_COMPACTION_CHECKPOINT_IDLE_SECONDS", "Main checkpoint idle (s)", "agent", 0, 86400, () => config.agent.contextCompaction.main.checkpointIdleSeconds, (value) => {
    config.agent.contextCompaction.main.checkpointIdleSeconds = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_MAIN_COMPACTION_CHECKPOINT_MAX_CHARS", "Main checkpoint max chars", "agent", 1, 200000, () => config.agent.contextCompaction.main.checkpointMaxChars, (value) => {
    config.agent.contextCompaction.main.checkpointMaxChars = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_MAIN_COMPACTION_COOLDOWN_SECONDS", "Main compaction cooldown (s)", "agent", 0, 86400, () => config.agent.contextCompaction.main.cooldownSeconds, (value) => {
    config.agent.contextCompaction.main.cooldownSeconds = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_TOPIC_COMPACTION_LAYER1_THRESHOLD", "Topic compaction L1 threshold", "agent", 0, 500000, () => config.agent.contextCompaction.topic.layer1Threshold, (value) => {
    config.agent.contextCompaction.topic.layer1Threshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_TOPIC_COMPACTION_LAYER2_THRESHOLD", "Topic compaction L2 threshold", "agent", 0, 500000, () => config.agent.contextCompaction.topic.layer2Threshold, (value) => {
    config.agent.contextCompaction.topic.layer2Threshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_TOPIC_COMPACTION_LAYER3_THRESHOLD", "Topic compaction L3 threshold", "agent", 0, 500000, () => config.agent.contextCompaction.topic.layer3Threshold, (value) => {
    config.agent.contextCompaction.topic.layer3Threshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_TOPIC_COMPACTION_LAYER4_THRESHOLD", "Topic compaction L4 threshold", "agent", 0, 500000, () => config.agent.contextCompaction.topic.layer4Threshold, (value) => {
    config.agent.contextCompaction.topic.layer4Threshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_TOPIC_COMPACTION_CHECKPOINT_THRESHOLD", "Topic checkpoint threshold", "agent", 0, 500000, () => config.agent.contextCompaction.topic.checkpointThreshold, (value) => {
    config.agent.contextCompaction.topic.checkpointThreshold = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_TOPIC_COMPACTION_CHECKPOINT_IDLE_SECONDS", "Topic checkpoint idle (s)", "agent", 0, 86400, () => config.agent.contextCompaction.topic.checkpointIdleSeconds, (value) => {
    config.agent.contextCompaction.topic.checkpointIdleSeconds = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_TOPIC_COMPACTION_CHECKPOINT_MAX_CHARS", "Topic checkpoint max chars", "agent", 1, 200000, () => config.agent.contextCompaction.topic.checkpointMaxChars, (value) => {
    config.agent.contextCompaction.topic.checkpointMaxChars = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),
  numberField("AGENT_TOPIC_COMPACTION_COOLDOWN_SECONDS", "Topic compaction cooldown (s)", "agent", 0, 86400, () => config.agent.contextCompaction.topic.cooldownSeconds, (value) => {
    config.agent.contextCompaction.topic.cooldownSeconds = value as number;
  }, envPath(".env.agent"), undefined, undefined, "agentCompaction"),

  modelField("MAIN_MODEL", "Main model", "modelMain", "MAIN_MODEL", () => config.main.model, (value) => { config.main.model = inheritedModelValue(value); }),
  numberField("MAIN_TEMPERATURE", "Main temperature", "model", 0, 2, () => rawEnvNumber("MAIN_TEMPERATURE", config.main.temperature), (value) => { config.main.temperature = inheritedNumberValue(value, config.agent.temperature); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 temperature。", "modelMain", true),
  numberField("MAIN_MAX_TOKENS", "Main max tokens", "model", 1, 200000, () => rawEnvNumber("MAIN_MAX_TOKENS", config.main.maxTokens), (value) => { config.main.maxTokens = inheritedNumberValue(value, config.agent.maxTokens); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 max tokens。", "modelMain", true),
  numberField("MAIN_MAX_ITERATIONS", "Main max iterations", "model", 1, 50, () => rawEnvNumber("MAIN_MAX_ITERATIONS", config.main.maxIterations), (value) => { config.main.maxIterations = inheritedNumberValue(value, config.agent.maxIterations); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 max iterations。", "modelMain", true),
  modelField("TOPIC_MODEL", "Topic model", "modelTopic", "TOPIC_MODEL", () => config.topic.model, (value) => { config.topic.model = inheritedModelValue(value); }),
  numberField("TOPIC_TEMPERATURE", "Topic temperature", "model", 0, 2, () => rawEnvNumber("TOPIC_TEMPERATURE", config.topic.temperature), (value) => { config.topic.temperature = inheritedNumberValue(value, config.agent.temperature); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 temperature。", "modelTopic", true),
  numberField("TOPIC_MAX_TOKENS", "Topic max tokens", "model", 1, 200000, () => rawEnvNumber("TOPIC_MAX_TOKENS", config.topic.maxTokens), (value) => { config.topic.maxTokens = inheritedNumberValue(value, config.agent.maxTokens); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 max tokens。", "modelTopic", true),
  numberField("TOPIC_MAX_ITERATIONS", "Topic max iterations", "model", 1, 50, () => rawEnvNumber("TOPIC_MAX_ITERATIONS", config.topic.maxIterations), (value) => { config.topic.maxIterations = inheritedNumberValue(value, config.agent.maxIterations); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 max iterations。", "modelTopic", true),
  modelField("EXEC_MODEL", "Exec model", "modelExec", "EXEC_MODEL", () => config.exec.model, (value) => { config.exec.model = inheritedModelValue(value); }),
  numberField("EXEC_TEMPERATURE", "Exec temperature", "model", 0, 2, () => rawEnvNumber("EXEC_TEMPERATURE", config.exec.temperature), (value) => { config.exec.temperature = inheritedNumberValue(value, config.agent.temperature); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 temperature。", "modelExec", true),
  numberField("EXEC_MAX_TOKENS", "Exec max tokens", "model", 1, 200000, () => rawEnvNumber("EXEC_MAX_TOKENS", config.exec.maxTokens), (value) => { config.exec.maxTokens = inheritedNumberValue(value, config.agent.maxTokens); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 max tokens。", "modelExec", true),
  numberField("EXEC_MAX_ITERATIONS", "Exec max iterations", "model", 1, 50, () => rawEnvNumber("EXEC_MAX_ITERATIONS", config.exec.maxIterations), (value) => { config.exec.maxIterations = inheritedNumberValue(value, config.agent.maxIterations); }, envPath(".env.agent"), undefined, "为空则继承通用 model 的 max iterations。", "modelExec", true),

  booleanField("DEBUG_FRONTEND_HOT_RELOAD", FRONTEND_MESSAGES.hotReloadLabel, "debug", () => config.debug.frontendHotReload, (value) => {
    config.debug.frontendHotReload = value as boolean;
  }, envPath(".env.debug")),
  numberField("DEBUG_TRACE_MAX_KEEP", "Trace max keep", "debug", 1, 1000, () => config.debug.traceMaxKeep, (value) => {
    config.debug.traceMaxKeep = value as number;
  }, envPath(".env.debug"), () => enforceDebugTraceLimits()),
  {
    key: "LOG_LEVEL",
    label: "Console log level",
    group: "debug",
    type: "select",
    envFile: envPath(".env.log"),
    editable: true,
    description: "Controls terminal log visibility. File logging still writes through the unified logger.",
    options: [
      { label: "Debug", value: "debug" },
      { label: "Info", value: "info" },
      { label: "Warn", value: "warn" },
      { label: "Error", value: "error" },
    ],
    getValue: () => config.log.level,
    setValue: (value) => {
      config.log.level = value === "debug" || value === "warn" || value === "error" ? value : "info";
    },
  },
  numberField("DEBUG_TRACE_MAX_BYTES", "Trace max bytes", "debug", 0, 1024 * 1024 * 1024, () => config.debug.traceMaxBytes, (value) => {
    config.debug.traceMaxBytes = value as number;
  }, envPath(".env.debug"), () => enforceDebugTraceLimits()),
  numberField("DEBUG_DETAIL_CACHE_MAX_BYTES", "Detail cache max bytes", "debug", 0, 1024 * 1024 * 1024, () => config.debug.detailCacheMaxBytes, (value) => {
    config.debug.detailCacheMaxBytes = value as number;
    debugDetailCache.setMaxBytes(value as number);
  }, envPath(".env.debug")),

  secretStatusField("DEEPSEEK_API_KEY", "DeepSeek API key", () => Boolean(config.deepseek.apiKey)),
  secretStatusField("TAVILY_API_KEY", "Tavily API key", () => Boolean(config.tavily.apiKey)),
  secretStatusField("ARK_API_KEY", "Ark API key", () => Boolean(config.ark.apiKey)),
  secretStatusField("NAPCAT_TOKEN", "NapCat token", () => Boolean(config.qq.napcatToken), "platformNapcat"),
  secretStatusField("QQBOT_APP_SECRET", "QQBot app secret", () => Boolean(config.qq.qqbot.appSecret), "platformQqbot"),
];

assertConfigDescriptions(fieldRegistry);

export function getDebugConfigState(): DebugConfigState {
  return {
    groups,
    fields: fieldRegistry.map(toPublicField),
    readOnlyStatus: {
      platformAdapter: config.platform.adapter,
      qqbotTransport: config.qq.qqbot.transport,
      qqbotApiTimeoutMs: config.qq.qqbot.apiTimeoutMs,
      usersJsonConfigured: config.qq.usersJsonConfigured,
      legacyAccountWhitelist: config.qq.legacyAccountWhitelist,
      userCount: config.qq.users.length,
      accountMappingCount: Object.keys(config.qq.accountToUser).length,
      napcatConfigured: Boolean(config.qq.napcatBaseUrl),
      qqbotConfigured: Boolean(config.qq.qqbot.appId && config.qq.qqbot.appSecret),
      deepseekConfigured: Boolean(config.deepseek.apiKey),
      tavilyConfigured: Boolean(config.tavily.apiKey),
      arkConfigured: Boolean(config.ark.apiKey),
    },
    validationErrors: validateConfig(),
  };
}

export function patchDebugConfig(values: Record<string, unknown>): DebugConfigPatchResult | DebugConfigPatchError {
  const errors: Record<string, string> = {};
  const updates: Array<{ field: ConfigFieldDefinition; value: ConfigValue }> = [];

  for (const [key, rawValue] of Object.entries(values)) {
    const field = fieldRegistry.find((item) => item.key === key);
    if (!field) {
      errors[key] = "Unknown config field";
      continue;
    }
    if (!field.editable || field.sensitive) {
      errors[key] = "This config field cannot be edited from the debug panel";
      continue;
    }

    const parsed = parseFieldValue(field, rawValue);
    if (!parsed.ok) {
      errors[key] = parsed.error;
      continue;
    }
    updates.push({ field, value: parsed.value });
  }

  if (Object.keys(errors).length > 0) return { success: false, errors };

  const previousValues = updates.map(({ field }) => ({ field, value: field.getValue() }));
  try {
    for (const { field, value } of updates) {
      field.setValue?.(value);
      process.env[field.key] = serializeEnvValue(value);
    }
    for (const { field, value } of updates) {
      writeEnvValue(resolveEnvFile(field), field.key, serializeEnvValue(value));
    }
    for (const { field } of updates) field.afterApply?.();
  } catch (err) {
    for (const { field, value } of previousValues) {
      field.setValue?.(value);
      process.env[field.key] = serializeEnvValue(value);
    }
    return { success: false, errors: { _global: `Save failed: ${String(err)}` } };
  }

  return {
    success: true,
    updated: updates.map(({ field }) => field.key),
    ...getDebugConfigState(),
  };
}

function stringListField(
  key: string,
  label: string,
  group: ConfigFieldGroup,
  getValue: () => string[],
  setValue: (value: ConfigValue) => void,
  envFile: string | (() => string) = platformEnvFile
): ConfigFieldDefinition {
  return {
    key,
    label,
    group,
    type: "stringList",
    envFile,
    editable: true,
    description: "Comma or newline separated. Values are normalized on save.",
    getValue,
    setValue,
  };
}

function stringField(
  key: string,
  label: string,
  group: ConfigFieldGroup,
  getValue: () => string,
  setValue: (value: ConfigValue) => void,
  envFile: string | (() => string),
  description?: string,
  afterApply?: () => void
): ConfigFieldDefinition {
  return { key, label, group, type: "string", envFile, editable: true, getValue, setValue, description, afterApply };
}

function booleanField(
  key: string,
  label: string,
  group: ConfigFieldGroup,
  getValue: () => boolean,
  setValue: (value: ConfigValue) => void,
  envFile: string | (() => string),
  description?: string,
  afterApply?: () => void
): ConfigFieldDefinition {
  return { key, label, group, type: "boolean", envFile, editable: true, getValue, setValue, description, afterApply };
}

function jsonField(
  key: string,
  label: string,
  group: ConfigFieldGroup,
  getValue: () => string,
  setValue: (value: ConfigValue) => void,
  envFile: string,
  description: string,
  afterApply?: () => void
): ConfigFieldDefinition {
  return { key, label, group, type: "json", envFile, editable: true, description, getValue, setValue, afterApply };
}

function modelField(
  key: string,
  label: string,
  section: ConfigFieldSection,
  envKey: string,
  getValue: () => string,
  setValue: (value: ConfigValue) => void
): ConfigFieldDefinition {
  return {
    key,
    label,
    group: "model",
    section,
    type: "string",
    envFile: envPath(".env.agent"),
    editable: true,
    allowEmpty: true,
    description: "为空则继承通用 model。",
    getValue: () => rawEnvString(envKey),
    setValue,
  };
}

/** attention 数据块开关：固定归入 Agent 分组的“注意力”子栏。 */
function attentionBlockField(
  key: string,
  label: string,
  getValue: () => boolean,
  setValue: (value: ConfigValue) => void
): ConfigFieldDefinition {
  return {
    key,
    label,
    group: "agent",
    section: "agentAttention",
    type: "boolean",
    envFile: envPath(".env.agent"),
    editable: true,
    getValue,
    setValue,
  };
}

/** attention 重新注入间隔：与数据块开关同栏展示。 */
function attentionIdleField(
  key: string,
  label: string,
  getValue: () => number,
  setValue: (value: ConfigValue) => void
): ConfigFieldDefinition {
  return {
    key,
    label,
    group: "agent",
    section: "agentAttention",
    type: "number",
    envFile: envPath(".env.agent"),
    editable: true,
    min: 0,
    max: 86400,
    getValue,
    setValue,
  };
}

function numberField(
  key: string,
  label: string,
  group: ConfigFieldGroup,
  min: number,
  max: number,
  getValue: () => number | string,
  setValue: (value: ConfigValue) => void,
  envFile: string | (() => string) = envPath(".env.agent"),
  afterApply?: () => void,
  description?: string,
  section?: ConfigFieldSection,
  allowEmpty = false
): ConfigFieldDefinition {
  return { key, label, group, section, type: "number", envFile, editable: true, allowEmpty, min, max, getValue, setValue, afterApply, description };
}

function secretStatusField(
  key: string,
  label: string,
  configured: () => boolean,
  group: ConfigFieldGroup = "status"
): ConfigFieldDefinition {
  return {
    key,
    label,
    group,
    type: "secretStatus",
    editable: false,
    sensitive: true,
    configured,
    getValue: () => "",
  };
}

function toPublicField(field: ConfigFieldDefinition): DebugConfigField {
  const sensitive = Boolean(field.sensitive);
  return {
    key: field.key,
    label: field.label,
    group: field.group,
    section: field.section,
    type: field.type,
    value: sensitive ? null : field.getValue(),
    editable: field.editable,
    sensitive,
    allowEmpty: Boolean(field.allowEmpty),
    description: configDescriptionByKey[field.key] ?? field.description ?? "",
    min: field.min,
    max: field.max,
    configured: field.configured?.(),
    options: field.options,
  };
}

function assertConfigDescriptions(fields: ConfigFieldDefinition[]): void {
  const missingKeys = fields
    .filter((field) => !hasChineseText(configDescriptionByKey[field.key]))
    .map((field) => field.key);
  if (missingKeys.length > 0) {
    throw new Error(`Config fields missing Chinese descriptions: ${missingKeys.join(", ")}`);
  }
}

function hasChineseText(value: string | undefined): boolean {
  return Boolean(value && /[\u4e00-\u9fff]/.test(value));
}

function parseFieldValue(field: ConfigFieldDefinition, value: unknown): { ok: true; value: ConfigValue } | { ok: false; error: string } {
  if (field.type === "stringList") {
    const parsed = Array.isArray(value)
      ? value.map((item) => String(item).trim()).filter(Boolean)
      : parseStringList(String(value ?? "").replace(/\r?\n/g, ","));
    return { ok: true, value: parsed };
  }

  if (field.type === "json") {
    const raw = String(value ?? "").trim();
    if (!raw) return { ok: false, error: "JSON must not be empty" };
    try {
      const users = parseQQUsersJson(raw);
      return { ok: true, value: JSON.stringify(users) };
    } catch (err) {
      return { ok: false, error: String(err instanceof Error ? err.message : err) };
    }
  }

  if (field.type === "number") {
    if (field.allowEmpty && (value === null || String(value ?? "").trim() === "")) {
      return { ok: true, value: "" };
    }
    const parsed = typeof value === "number" ? value : parseNumber(String(value ?? ""), Number.NaN);
    if (field.key.startsWith("ACTIVITY_RECORDER_") && !Number.isInteger(parsed)) {
      return { ok: false, error: FRONTEND_MESSAGES.activityInteger };
    }
    if (!Number.isFinite(parsed)) return { ok: false, error: "Must be a valid number" };
    if (field.min !== undefined && parsed < field.min) return { ok: false, error: `Must be >= ${field.min}` };
    if (field.max !== undefined && parsed > field.max) return { ok: false, error: `Must be <= ${field.max}` };
    return { ok: true, value: parsed };
  }

  if (field.type === "select") {
    const parsed = String(value ?? "").trim();
    const allowed = field.options?.some((option) => option.value === parsed);
    if (!allowed) return { ok: false, error: "Invalid option" };
    return { ok: true, value: parsed };
  }

  if (field.type === "boolean") {
    return { ok: true, value: typeof value === "boolean" ? value : parseBoolean(String(value ?? ""), false) };
  }

  return { ok: true, value: String(value ?? "").trim() };
}

function rawEnvString(key: string): string {
  return String(process.env[key] ?? "").trim();
}

function rawEnvNumber(key: string, effectiveValue: number): number | string {
  const raw = rawEnvString(key);
  return raw ? effectiveValue : "";
}

function inheritedModelValue(value: ConfigValue): string {
  return String(value || "").trim() || config.deepseek.model;
}

function inheritedNumberValue(value: ConfigValue, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

function syncInheritedModelOverrides(): void {
  if (!rawEnvString("MAIN_MODEL")) config.main.model = config.deepseek.model;
  if (!rawEnvString("TOPIC_MODEL")) config.topic.model = config.deepseek.model;
  if (!rawEnvString("EXEC_MODEL")) config.exec.model = config.deepseek.model;
  if (!rawEnvString("MAIN_TEMPERATURE")) config.main.temperature = config.agent.temperature;
  if (!rawEnvString("TOPIC_TEMPERATURE")) config.topic.temperature = config.agent.temperature;
  if (!rawEnvString("EXEC_TEMPERATURE")) config.exec.temperature = config.agent.temperature;
  if (!rawEnvString("MAIN_MAX_TOKENS")) config.main.maxTokens = config.agent.maxTokens;
  if (!rawEnvString("TOPIC_MAX_TOKENS")) config.topic.maxTokens = config.agent.maxTokens;
  if (!rawEnvString("EXEC_MAX_TOKENS")) config.exec.maxTokens = config.agent.maxTokens;
  if (!rawEnvString("MAIN_MAX_ITERATIONS")) config.main.maxIterations = config.agent.maxIterations;
  if (!rawEnvString("TOPIC_MAX_ITERATIONS")) config.topic.maxIterations = config.agent.maxIterations;
  if (!rawEnvString("EXEC_MAX_ITERATIONS")) config.exec.maxIterations = config.agent.maxIterations;
}

const platformReloadHooks = new Set<() => void>();
const accessReloadHooks = new Set<() => void>();
const heartbeatReloadHooks = new Set<() => void>();

export function registerPlatformReloadHook(hook: () => void): () => void {
  platformReloadHooks.add(hook);
  return () => platformReloadHooks.delete(hook);
}

export function registerAccessReloadHook(hook: () => void): () => void {
  accessReloadHooks.add(hook);
  return () => accessReloadHooks.delete(hook);
}

export function registerHeartbeatReloadHook(hook: () => void): () => void {
  heartbeatReloadHooks.add(hook);
  return () => heartbeatReloadHooks.delete(hook);
}

function runPlatformReloadHooks(): void {
  for (const hook of platformReloadHooks) hook();
}

function runAccessReloadHooks(): void {
  for (const hook of accessReloadHooks) hook();
}

function runHeartbeatReloadHooks(): void {
  for (const hook of heartbeatReloadHooks) hook();
}

function resolveEnvFile(field: ConfigFieldDefinition): string {
  if (typeof field.envFile === "function") return field.envFile();
  return field.envFile ?? envPath(".env.local");
}

function serializeEnvValue(value: ConfigValue): string {
  if (Array.isArray(value)) return value.join(",");
  return String(value);
}

function usersJsonValue(): string {
  return JSON.stringify(config.qq.users, null, 2);
}

function applyUsersJson(raw: string): void {
  const users = parseQQUsersJson(raw);
  const identity = buildQQIdentityConfig(users, config.qq.legacyAccountWhitelist, config.qq.adminIds);
  config.qq.users = identity.users;
  config.qq.accountToUser = identity.accountToUser;
  config.qq.userWhitelist = identity.userWhitelist;
  config.qq.whitelist = identity.userWhitelist;
  config.qq.adminIds = identity.adminIds;
  config.qq.usersJsonConfigured = true;
  config.qq.usersJsonRaw = JSON.stringify(identity.users);
}

function writeEnvValue(envFile: string, key: string, value: string): void {
  const cwd = path.resolve(process.cwd());
  const target = path.resolve(cwd, envFile);
  if (!target.startsWith(cwd + path.sep)) {
    throw new Error(`env path escapes workspace: ${envFile}`);
  }

  const lines = fs.existsSync(target) ? fs.readFileSync(target, "utf-8").split(/\r?\n/) : [];
  let replaced = false;
  const nextLines = lines.map((line) => {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=/);
    if (match?.[1] !== key) return line;
    replaced = true;
    return `${key}=${value}`;
  });

  if (!replaced) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== "") nextLines.push("");
    nextLines.push(`${key}=${value}`);
  }

  fs.writeFileSync(target, nextLines.join("\n").replace(/\n*$/, "\n"), "utf-8");
}
