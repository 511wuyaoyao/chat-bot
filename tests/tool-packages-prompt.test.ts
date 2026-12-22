/**
 * 验证系统提示词按执行目录介绍实际可用的工具包，参数仅由 API 工具定义承载。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { formatToolPackages } from "../src/prompt/tools/output";
import { CREATE_REMINDER_DEFINITION, UPDATE_REMINDER_DEFINITION } from "../src/prompt/tools/schedule/output";
import {
  MAIN_CONVERSATION_DATA_RULES, MAIN_DELEGATE_RULES,
  MAIN_PHYSICAL_FACT_RULES, MAIN_WEB_RULES,
} from "../src/prompt/tools/main-package-rules";
import {
  EXEC_CONVERSATION_DATA_RULES, EXEC_PHYSICAL_FACT_RULES,
} from "../src/prompt/tools/exec-package-rules";
import type { ToolDefinition } from "../src/agent/tool-registry";

function tool(name: string): ToolDefinition {
  return {
    type: "function",
    function: {
      name,
      description: `${name} description`,
      parameters: { type: "object", properties: { secretParameter: { type: "string" } } },
    },
  };
}

test("工具包只展示本 Agent 可用的工具及其目录说明", () => {
  const text = formatToolPackages([tool("get_tree"), tool("get_topic_context"), tool("create_task"), tool("delegate")]);
  assert.match(text, /对话沉淀工具包[\s\S]*可用工具：get_topic_context、get_tree/);
  assert.match(text, /物理事实工具包[\s\S]*Task 工具[\s\S]*create_task/);
  assert.match(text, /执行助理工具包[\s\S]*可用工具：delegate/);
  assert.doesNotMatch(text, /工具包：|知识库工具包|话题工具包/);
  assert.doesNotMatch(text, /update_task|update_memory|secretParameter|description/);
});

test("话题与知识库工具在同一个包中，且只列出当前 Agent 的工具", () => {
  const text = formatToolPackages([tool("push_topic"), tool("add_entry"), tool("get_entry")]);
  assert.equal((text.match(/对话沉淀工具包/g) ?? []).length, 1);
  assert.match(text, /可用工具：push_topic、get_entry、add_entry/);
  assert.doesNotMatch(text, /get_topic_context|ask_user|get_tree/);
});

test("Delivery 校准规则只在主 Agent 的物理事实工具包中出现一次", () => {
  const delivery = [tool("get_deliveries"), tool("update_delivery")];
  const text = formatToolPackages([tool("get_entry"), ...delivery, tool("deepseek_web_search")], "main");
  const rules = text.slice(text.indexOf("物理事实工具包"), text.indexOf("联网搜索工具包"));
  const heading = "Delivery 完成确认与实际时间校准";
  assert.equal(text.split(heading).length, 2);
  assert.match(rules, /三、详细规则[\s\S]*Delivery 完成确认与实际时间校准[\s\S]*按原计划日期定位具体实例[\s\S]*correct_actual_time/);
  assert.match(rules, /唯一匹配且满足完成条件时，直接用 update_delivery 的 complete/);
  assert.match(rules, /取行为开始时间，定时 Task 取实际完成时间/);
  assert.ok(!formatToolPackages(delivery, "exec").includes(heading));
  for (const item of delivery) assert.ok(!formatToolPackages([item], "main").includes(heading));
});

test("物理事实工具包先介绍数据关系，再介绍工具树，最后列规则", () => {
  const text = formatToolPackages([
    tool("get_activity_timeline"), tool("get_top_reminders"),
    tool("get_events"), tool("get_tasks"), tool("get_records"),
    tool("get_reminders"), tool("get_markers"),
  ]);
  assert.equal((text.match(/物理事实工具包/g) ?? []).length, 1);
  const data = text.indexOf("一、基础数据结构与关系");
  const tools = text.indexOf("二、各类工具");
  const rules = text.indexOf("三、详细规则");
  assert.ok(data >= 0 && data < tools && tools < rules);
  assert.match(text, /Event：占用一段时间的日程安排；timeRules 定义实例的发生时间与持续时长/);
  assert.match(text, /Reminder：事前提醒规则模块，关联一个 Event 或 Task/);
  assert.match(text, /Delivery：独立保存的单次处理项，由 Reminder 生成/);
  assert.match(text, /├─ get_activity_timeline（顶层综合查询）/);
  assert.match(text, /├─ get_top_reminders（顶层优先提醒）/);
  assert.match(text, /Event 工具\n  │  └─ get_events/);
  assert.match(text, /Task 工具\n  │  └─ get_tasks/);
  assert.match(text, /Record 工具\n  │  └─ get_records/);
  assert.match(text, /Reminder 工具\n  │  └─ get_reminders/);
  assert.equal((text.match(/get_top_reminders（顶层优先提醒）/g) ?? []).length, 1);
  assert.match(text, /get_top_reminders（顶层优先提醒）[\s\S]*影响下轮评分，不表示已发送/);
  assert.match(text, /终极 Delivery 是到期标记，不算事前提醒/);
  assert.match(text, /Marker 工具\n     └─ get_markers/);
  assert.doesNotMatch(text, /query_accounting|账本交易工具/);
  assert.doesNotMatch(text, /日程工具包|现实记录工具包|记账工具包|健康时间线工具包/);
});

test("事前提醒价值决定是否配置语义 Reminder，到期标记和到点开口不算事前提醒", () => {
  const text = formatToolPackages([tool("create_event"), tool("create_task"), tool("create_reminder")]);
  assert.match(text, /只要事项在发生或截止前有提醒价值，就应配置/);
  assert.match(text, /只有完全没有事前提醒必要时才不配置/);
  assert.match(text, /到点开口不算事前 Reminder/);
  assert.match(text, /普通 Event 的单纯事前提醒尚无适配模型/);
});

test("进展跟进参数只在创建、修改工具 schema 中说明取值影响", () => {
  const text = formatToolPackages([tool("create_reminder")]);
  assert.doesNotMatch(text, /flexDays=2|escalationFactor 取 0 到 1|urgencyMultiplier 必须大于 0/);
  for (const definition of [CREATE_REMINDER_DEFINITION, UPDATE_REMINDER_DEFINITION]) {
    const schema = JSON.stringify(definition.function.parameters);
    assert.match(schema, /标准跟进日前后各延伸的天数/);
    assert.match(schema, /窗口后分数走势/);
    assert.match(schema, /不改变候选窗口、周期或实际发送次数/);
  }
});

test("每个工具包按数据、工具、规则组织，Main 原文归入对应规则区", () => {
  const names = ["get_entry", "get_activity_timeline", "deepseek_web_search", "update_memory", "delegate"];
  const text = formatToolPackages(names.map(tool), "main");
  const titles = ["对话沉淀工具包", "物理事实工具包", "联网搜索工具包", "长期记忆工具包", "执行助理工具包"];
  for (let i = 0; i < titles.length; i++) {
    const start = text.indexOf(titles[i]);
    const end = i + 1 < titles.length ? text.indexOf(titles[i + 1]) : text.length;
    const section = text.slice(start, end);
    assert.ok(start >= 0 && end > start);
    assert.ok(section.indexOf("一、基础数据结构与关系") < section.indexOf("二、各类工具"));
    assert.ok(section.indexOf("二、各类工具") < section.indexOf("三、详细规则"));
  }
  assert.ok(text.includes(MAIN_CONVERSATION_DATA_RULES));
  assert.ok(text.includes(MAIN_PHYSICAL_FACT_RULES));
  assert.ok(text.includes(MAIN_WEB_RULES));
  assert.ok(text.includes(MAIN_DELEGATE_RULES));
  for (const block of [MAIN_CONVERSATION_DATA_RULES, MAIN_PHYSICAL_FACT_RULES, MAIN_WEB_RULES, MAIN_DELEGATE_RULES]) {
    assert.equal(text.split(block).length - 1, 1);
  }
});

test("Exec 的原有分类与目录规则迁入相应工具包", () => {
  const text = formatToolPackages([tool("get_entry"), tool("create_event")], "exec");
  assert.ok(text.includes(EXEC_CONVERSATION_DATA_RULES));
  assert.ok(text.includes(EXEC_PHYSICAL_FACT_RULES));
});
