/**
 * 将模型可见的工具说明按职责组织；物理事实工具包以树结构介绍。
 * 具体工具 schema 由 API 的 tools 字段传输。
 */

import type { ToolDefinition } from "../../agent/tool-registry";
import { REMINDER_MODEL_GUIDE } from "./schedule/output";
import {
  MAIN_CONVERSATION_DATA_RULES,
  MAIN_DELEGATE_RULES,
  MAIN_DELIVERY_RULES,
  MAIN_PHYSICAL_FACT_RULES,
  MAIN_WEB_RULES,
} from "./main-package-rules";
import { EXEC_CONVERSATION_DATA_RULES, EXEC_PHYSICAL_FACT_RULES } from "./exec-package-rules";

type AgentRole = "main" | "exec" | "topic";

const PACKAGE_STRUCTURES: Record<string, string> = {
  conversation_data: "- Topic：一段对话的主题索引，可关联多轮对话；Entry：按目录、Markdown 文件和条目组织的知识内容。Topic 标注与 Entry 写入是两个动作，一个 Topic 可关联多个 Entry，一个 Entry 也可归属多个 Topic。",
  web: "- 查询词用于检索外部网页；结果包含内容摘要与来源链接。图片直链属于检索结果，不是已保存的用户资料。",
  memory_tools: "- 长期记忆按用户保存为两个分区，并带 revision；update_memory 提交完整修订稿，通过 revision 防止旧版本覆盖新内容。",
  delegate: "- 执行计划由主 Agent 提交给执行助理；执行助理按步骤调用自身可用工具，再将执行结果返回主 Agent。",
};

const MAIN_PACKAGE_RULES: Record<string, string> = {
  conversation_data: MAIN_CONVERSATION_DATA_RULES,
  web: MAIN_WEB_RULES,
  delegate: MAIN_DELEGATE_RULES,
};

const PACKAGES = [
  {
    name: "conversation_data",
    title: "对话沉淀工具包",
    tools: ["get_topic_context", "push_topic", "ask_user", "get_tree", "get_entry", "add_entry", "update_entry", "delete_entry", "create_folder", "update_folder", "delete_folder", "delete_file"],
    guide: "用于检索既往对话形成的话题及知识条目；具备写入工具时，维护话题标注和知识库内容。先定位相关话题或条目，写入前核对已有内容；话题标注不等于知识库写入。知识条目记录内容与事实，不代替日程、任务或提醒。",
  },
  {
    name: "web",
    title: "联网搜索工具包",
    tools: ["deepseek_web_search", "tavily_search"],
    guide: "用于核实会变化的外部事实和查找来源。根据搜索结果回答，不把搜索摘要或推测当成已核实事实。",
  },
  {
    name: "memory_tools",
    title: "长期记忆工具包",
    tools: ["update_memory"],
    guide: "用于修订用户已明确表达或确认的稳定事实与长期偏好。保留无关旧内容，使用当前 revision；不要把助手推测或一次性状态写入。",
  },
  {
    name: "delegate",
    title: "执行助理工具包",
    tools: ["delegate"],
    guide: "用于委派需要多步骤协调的任务。计划需写清目标、步骤与工具思路；简单操作直接使用相应工具。",
  },
] as const;

const PHYSICAL_FACT_TOOL_BRANCHES = [
  { title: "Event 工具", tools: ["create_event", "get_events", "update_event", "delete_event"] },
  { title: "Task 工具", tools: ["create_task", "get_tasks", "update_task", "delete_task"] },
  { title: "Record 工具", tools: ["create_record", "get_records", "update_record", "delete_record"] },
  { title: "Reminder 工具", tools: ["create_reminder", "get_reminders", "update_reminder"] },
  { title: "Marker 工具", tools: ["create_marker", "get_markers", "update_marker", "delete_marker"] },
  { title: "Delivery 工具", tools: ["get_deliveries", "update_delivery"] },
] as const;

function formatRealWorldPackage(available: Set<string>, known: Set<string>, role?: AgentRole): string | null {
  const timeline = available.has("get_activity_timeline");
  const preview = available.has("get_top_reminders");
  const branches = PHYSICAL_FACT_TOOL_BRANCHES.flatMap((branch) => {
    const names = branch.tools.filter((name) => available.has(name));
    if (!names.length) return [];
    names.forEach((name) => known.add(name));
    return [{ title: branch.title, detail: names.join("、") }];
  });
  if (!timeline && !preview && branches.length === 0) return null;
  if (timeline) known.add("get_activity_timeline");
  if (preview) known.add("get_top_reminders");
  const nodes = [
    ...(timeline ? [{ title: "get_activity_timeline（顶层综合查询）", detail: "按时段读取 Event、Task、Marker 实例与设备观测" }] : []),
    ...(preview ? [{ title: "get_top_reminders（顶层优先提醒）", detail: "取当前最高分的 n 份提醒；进入结果会影响下轮评分，不表示已发送" }] : []),
    ...branches,
  ];
  const tree = nodes.map((node, index) => {
    const last = index === nodes.length - 1;
    return `  ${last ? "└" : "├"}─ ${node.title}\n  ${last ? " " : "│"}  └─ ${node.detail}`;
  });
  const reminder = ["create_reminder", "get_reminders", "update_reminder", "get_top_reminders"]
    .some((name) => available.has(name)) ? `\n${REMINDER_MODEL_GUIDE}` : "";
  return [
    "物理事实工具包",
    "一、基础数据结构与关系",
    "先判断用户表达的是有明确目的的事项，还是标记信息。",
    "事项组（Event、Task）承载用户的目标。Event 表达要安排什么，Task 表达要完成什么。",
    "标记组（Record、Reminder）本身没有独立的完成目标。Record 标记哪段时间实际发生了什么，Reminder 标记何时需要提醒用户关注某个事项。",
    "例如，同样是跑步，明晚安排半小时跑步是 Event，本周内跑完五公里是 Task，昨晚实际跑了半小时是 Record，截止前提醒我跑完五公里是该 Task 的 Reminder。",
    "- Event：占用一段时间的日程安排；timeRules 定义实例的发生时间与持续时长。",
    "- Task：只有截止时间的任务事项；timeRules 定义各次任务的截止时间点，没有持续时长。",
    "- Record：用起止时间标记已发生的活动，如睡眠、正式运动、工作或观影。保留来源、证据、时间精度和确认状态，不占用计划时段。",
    "- Reminder：事前提醒规则模块，关联一个 Event 或 Task；宿主创建时会配套建立内部默认 Reminder，它本身不表示已设置事前提醒。Marker 与 Record 不关联 Reminder。",
    "- Delivery：独立保存的单次处理项，由 Reminder 生成；终极 Delivery 是到期标记，不算事前提醒，按宿主实例在生成窗口内创建，不嵌入 Reminder。",
    "- Marker：标记日期或时刻上的事实，没有完成状态。普通标记可维护，交易标记由账本插件同步，Agent 只读。",
    "设备观测中的睡眠和正式运动可同步为 Record。完成事项本身不能证明实际起止时间，不自动创建或绑定 Record。",
    "二、各类工具",
    "物理事实",
    ...tree,
    "三、详细规则",
    "- 先根据用户意图区分占用时间、待完成事项、日期事实和已发生行为，再选对应的查询或写入工具。综合时间线用于按时段查看日程实例与设备观测；账本和全部 Record 仍分别查询。",
    "- 时间经过不代表 Event / Task 已完成；取消且保留历史时更新状态，只有明确永久移除时才删除。Marker 没有完成状态。",
    "- 创建 Record 必须有可信的起止时间和可回溯证据；区分用户陈述、设备观测与 Agent 推断。日程计划、低步数或缺少设备数据不能单独证明行为发生或未发生。",
    available.has("get_markers")
      ? "- 用 get_markers 查账。核对单笔交易时查明细，分析收支时查汇总。相同备注可能对应多个地点，无法确定用户指哪笔时先澄清。"
      : "",
    "- 查询账本以工具返回的同步状态、时间范围和结果为准，不补造缺失交易。不能把当天唯一一笔消费当成指定交易，或用消息时间代替付款时间。",
    reminder,
    role === "main" && available.has("get_deliveries") && available.has("update_delivery") ? MAIN_DELIVERY_RULES : "",
    role === "main" ? MAIN_PHYSICAL_FACT_RULES : "",
    role === "exec" ? EXEC_PHYSICAL_FACT_RULES : "",
  ].filter(Boolean).join("\n");
}

/** 只介绍本 Agent 实际可用的工具包，不在系统提示词中重复参数 schema。 */
export function formatToolPackages(tools: ToolDefinition[], role?: AgentRole): string {
  if (tools.length === 0) return "当前没有可用工具。";
  const available = new Set(tools.map((tool) => tool.function.name));
  const known = new Set<string>();
  // 静默工具由主提示词的回复权限说明，业务工具树不重复列出。
  if (role === "main") known.add("stay_silent");
  const realWorldPackage = formatRealWorldPackage(available, known, role);
  const sections = PACKAGES.flatMap((group) => {
    const names = group.tools.filter((name) => available.has(name));
    if (names.length === 0) return [];
    names.forEach((name) => known.add(name));
    return [[
      group.title,
      "一、基础数据结构与关系",
      PACKAGE_STRUCTURES[group.name],
      "二、各类工具",
      `可用工具：${names.join("、")}`,
      "三、详细规则",
      group.guide,
      role === "main" ? MAIN_PACKAGE_RULES[group.name] : "",
      role === "exec" && group.name === "conversation_data" ? EXEC_CONVERSATION_DATA_RULES : "",
    ].filter(Boolean).join("\n")];
  });
  if (realWorldPackage) sections.splice(1, 0, realWorldPackage);
  const unknown = [...available].filter((name) => !known.has(name));
  if (unknown.length) sections.push(`其他工具\n可用工具：${unknown.join("、")}。请以 API 工具定义为准。`);
  return sections.join("\n\n");
}
