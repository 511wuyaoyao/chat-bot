/**
 * 执行 Agent 工具选单
 * 从全局工具目录选取执行 Agent 需要的工具
 */

import { toolRegistry, ToolDefinition } from "../../tool-registry";

/** 执行 Agent 选用 */
const SELECTED = [
  "tavily_search",
  "get_entry",
  "get_tree",
  "get_activity_timeline",
  "create_event",
  "create_task",
  "get_events",
  "update_event",
  "delete_event",
  "get_tasks",
  "update_task",
  "delete_task",
  "create_reminder",
  "get_reminders",
  "update_reminder",
  "get_top_reminders",
  "get_deliveries",
  "update_delivery",
  "create_marker",
  "get_markers",
  "update_marker",
  "delete_marker",
  "create_record",
  "get_records",
  "update_record",
  "delete_record",
];

export function getExecTools(): ToolDefinition[] {
  return SELECTED.map((name) => {
    const def = toolRegistry.getDefinitions().find((d) => d.function.name === name);
    if (!def) throw new Error(`执行 Agent 选用了未注册的工具: ${name}`);
    return def;
  });
}
