// 到点主动对话的模型提示词。
import { buildAccountingPrompt } from "./accounting";
export const PROACTIVE_MESSAGE = `系统给你一个主动对话的机会。请按以下步骤，在发送最终回复前完成所有准备：

1. 先了解现状：查看用户记忆、关注话题和待处理事项
2. 做研究：根据需要使用可用工具获取最新信息或检查待办
3. 整理成结果：把你发现的最有价值的内容，组织成一条自然流畅的消息发给用户

注意：必须调用工具做实际研究工作，不要凭空编造。`;

/** 条目级主动对话的输入：字段自持，不依赖 schedule_tools 的类型。 */
export interface ProactiveChatPromptInput {
  ownerType: "event" | "task" | "marker";
  title: string;
  /** YYYY-MM-DD 或 YYYY-MM-DD HH:mm。 */
  scheduledAt: string;
  urgency: "宽松" | "正常" | "优先" | "紧急";
  description?: string;
  sourceText?: string;
  accountingBill?: boolean;
  location?: string;
}

const PROACTIVE_CHAT_KIND_LABELS = {
  event: "日程",
  task: "任务",
  marker: "日期标记",
} as const;

/**
 * 到点主动对话的提示词：只给类型标签、标题、人类可读时间、非默认紧急程度与补充说明，
 * 不带任何内部 ID、状态枚举或字段名；开口方向由 description（缺失时用 sourceText 兜底）引导。
 */
export function buildProactiveChatPrompt(input: ProactiveChatPromptInput): string {
  if (input.ownerType === "marker" && input.accountingBill) return buildAccountingPrompt(input);
  const kind = PROACTIVE_CHAT_KIND_LABELS[input.ownerType];
  const guide = input.description ?? (input.sourceText ? input.sourceText.slice(0, 120) : "");
  const lines = [
    `定时主动对话触发：下面这条${kind}刚到点，请你主动开口，和用户说一句自然的话。`,
    "",
    `${kind}：${input.title}`,
    `时间：${formatOccurrenceLabel(input.scheduledAt)}`,
  ];
  if (input.urgency !== "正常") lines.push(`紧急程度：${input.urgency}`);
  if (guide) lines.push(`补充说明（本次开口的方向与内容指引）：${guide}`);
  lines.push(
    "",
    "要求：",
    "1. 需要的话先调用工具做准备（查看记忆、关注话题、待办清单，或联网搜索最新信息），准备好后再给出最终回复。",
    `2. 只围绕这条${kind}开口，内容方向以补充说明为准；语气自然，像你自己想起这件事。`,
    "3. 不要提及提醒系统、定时任务、扫描、字段等内部说法，不要复述本条指令，不要输出字段名。",
    "4. 补充说明之外的事实不要编造；不确定的信息用询问的方式带过。",
    "5. 篇幅控制在 200 字以内。"
  );
  return lines.join("\n");
}

/** 10月15日 星期四 09:00 / 10月15日 星期四（全天）；按日期字段计算星期，不做时区转换。 */
function formatOccurrenceLabel(scheduledAt: string): string {
  const [day, time] = scheduledAt.split(" ");
  const [year, month, date] = day.split("-").map(Number);
  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  const weekday = weekdays[new Date(Date.UTC(year, month - 1, date)).getUTCDay()];
  const label = `${month}月${date}日 ${weekday}`;
  return time ? `${label} ${time}` : `${label}（全天）`;
}
