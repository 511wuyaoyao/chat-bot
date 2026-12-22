/**
 * 模型输入的统一公开入口。
 */

// ====== 重导出 ======

export * from "./tools/output";
export * from "./attention";
export * from "./memory";
export * from "./checkpoint-compaction";
export * from "./main-agent";
export * from "./exec-agent";
export * from "./topic-agent";

// ====== Agent Loop 内部消息 ======

export const AGENT_FORCE_REPLY =
  "你已经执行了足够的操作。现在请根据工具返回的结果，用自然的中文给用户一个总结性的回复。不要再调用工具。";

export const AGENT_PLEASE_REPLY = "请根据你的判断回复用户，不要沉默。";

// ====== 兜底模型提示词 ======

export const QA_FALLBACK_PROMPT =
  "你是用户的个人助理。当前消息处理出现了技术问题。" +
  "请简短回复用户（不超过 100 字），如实告知暂时无法处理，建议稍后重试。" +
  "保持一贯风格：纯文本，不用 markdown，不用 emoji，不用俏皮语气词。";
