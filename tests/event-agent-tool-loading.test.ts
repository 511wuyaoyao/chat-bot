/**
 * 验证 Event / Task / Marker / Reminder 工具已替换旧 schedule 工具，并同时注入 Main Agent 与 Exec Agent。
 */

import assert from "node:assert/strict";
import test from "node:test";
import "../src/tools";
import { getExecTools } from "../src/agent/agents/exec-agent/output";
import { getMainTools } from "../src/agent/agents/main-agent/output";
import { toolRegistry } from "../src/agent/tool-registry";
import { buildPromptExec, buildPromptMain } from "../src/prompt/output";

const EVENT_TOOLS = ["create_event", "get_events", "update_event", "delete_event"];
const TASK_TOOLS = ["create_task", "get_tasks", "update_task", "delete_task"];
const MARKER_TOOLS = ["create_marker", "get_markers", "update_marker", "delete_marker"];
const REMINDER_TOOLS = ["create_reminder", "get_reminders", "update_reminder", "get_top_reminders", "get_deliveries", "update_delivery"];
const LEGACY_SCHEDULE_TOOLS = [
  "query_accounting",
  "add_schedule",
  "update_schedule",
  "delete_schedule",
  "query_schedules",
];

function names(tools: Array<{ function: { name: string } }>): string[] {
  return tools.map((tool) => tool.function.name);
}

test("全局工具目录注册 Event、Task、Marker 与 Reminder 工具", () => {
  const registered = names(toolRegistry.getDefinitions());
  for (const name of [...EVENT_TOOLS, ...TASK_TOOLS, ...MARKER_TOOLS, ...REMINDER_TOOLS]) {
    assert.equal(registered.includes(name), true, name);
  }
  assert.equal(registered.includes("delete_reminder"), false);
  for (const name of LEGACY_SCHEDULE_TOOLS) assert.equal(registered.includes(name), false);
});

test("Main Agent 加载 Event、Task、Marker、Reminder 工具并移除旧 schedule 工具", () => {
  const tools = getMainTools();
  const selected = names(tools);
  for (const name of [...EVENT_TOOLS, ...TASK_TOOLS, ...MARKER_TOOLS, ...REMINDER_TOOLS]) {
    assert.equal(selected.includes(name), true, name);
  }
  for (const name of LEGACY_SCHEDULE_TOOLS) assert.equal(selected.includes(name), false);

  const prompt = buildPromptMain(tools);
  for (const name of [...EVENT_TOOLS, ...TASK_TOOLS, ...MARKER_TOOLS, ...REMINDER_TOOLS]) {
    assert.match(prompt, new RegExp(name));
  }
  assert.doesNotMatch(prompt, /add_schedule|update_schedule|delete_schedule|query_schedules/);
});

test("Exec Agent 加载 Event、Task、Marker、Reminder 工具并移除旧 schedule 工具", () => {
  const tools = getExecTools();
  const selected = names(tools);
  for (const name of [...EVENT_TOOLS, ...TASK_TOOLS, ...MARKER_TOOLS, ...REMINDER_TOOLS]) {
    assert.equal(selected.includes(name), true, name);
  }
  for (const name of LEGACY_SCHEDULE_TOOLS) assert.equal(selected.includes(name), false);

  const prompt = buildPromptExec(tools);
  assert.match(prompt, /create_event \/ get_events \/ update_event/);
  assert.match(prompt, /create_task \/ get_tasks \/ update_task/);
  assert.match(prompt, /create_marker \/ get_markers \/ update_marker/);
  assert.doesNotMatch(prompt, /add_schedule|update_schedule|delete_schedule|query_schedules/);
});
