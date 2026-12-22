/**
 * 最高层模型上下文压缩提示词。
 */

import type { ContextCompactionActor } from "../agent/session/context-manager/common";

const CHAT_RULES = `闲聊处理规则：
- 纯寒暄、无对象测试、重复空话可以丢弃。
- 用户的催促、纠错、不满、确认、否定和短句指代必须保留，并补全指代对象。
- 闲聊里夹带的偏好、计划、兴趣或反复关注对象，不要当普通闲聊丢弃。
- 保留情绪和关系信号时只写一句状态线索，不保留流水账。`;

export function buildCheckpointCompactionPrompt(actor: ContextCompactionActor, maxChars: number): string {
  const actorPrompt = actor === "main-agent" ? MAIN_CHECKPOINT_PROMPT : TOPIC_CHECKPOINT_PROMPT;
  return [
    "你正在执行最高层上下文 checkpoint 压缩。本次任务只输出压缩摘要。",
    `输出不得超过 ${maxChars} 个中文字符。`,
    "不要解释压缩过程，不要输出 Markdown 代码块。",
    actorPrompt,
    CHAT_RULES,
  ].join("\n\n");
}

const MAIN_CHECKPOINT_PROMPT = `main-agent 压缩目标：
- 保留用户最近真正想解决的问题、当前任务状态，以及用户最近的确认、否定、催促或纠错。
- 保留最近 3 到 8 条关键消息的简短复述；短句和代词要补全指代对象。
- 列出最相关 topic 的精确名称、相关原因、是否建议下一轮调用 get_topic_context、触发条件。
- 工具结果只保留调用目的、关键结论、成功/失败状态和后续影响；删除长原文。
- 下一步要说明下一轮 main-agent 应直接回答什么、先查什么、是否要向用户确认、避免重复做什么。`;

const TOPIC_CHECKPOINT_PROMPT = `topic-agent 压缩目标：
- 保留当前待判断 topic、已有 topic 精确名称或新 topic 建议名称。
- 保留 persist 判断、entry 写入状态、先读后写状态和目录整理状态。
- main-agent 说“后台会处理”不能当作已完成；只有工具结果能证明写入、更新、删除或整理成功。
- 若目录整理已完成，只保留最终关键变化，不保留完整目录树。
- 下一步要说明 topic-agent 应 push_topic、get_tree、get_entry、写入、更新、停止还是询问用户。`;
