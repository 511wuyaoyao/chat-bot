/**
 * 主 Agent 工具选单
 * 从全局工具目录选取 + 自有 delegate 工具
 */

import { DELEGATE_DEFINITION } from "../../../prompt/tools/delegate";

import { toolRegistry, ToolDefinition } from "../../tool-registry";
import { execAgent } from "../exec-agent/output";
import { ProgressCallback } from "../../agent-loop";

/** 主 Agent 选用 */
const SELECTED = [
  "deepseek_web_search",
  "get_entry",
  "get_tree",
  "get_topic_context",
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

/** delegate 工具定义（主 Agent 自有，不在全局目录中） */
const DELEGATE_DEF: ToolDefinition = DELEGATE_DEFINITION;

/** 获取主 Agent 的工具定义列表 */
export function getMainTools(): ToolDefinition[] {
  const defs: ToolDefinition[] = [];

  for (const name of SELECTED) {
    const def = toolRegistry.getDefinitions().find((d) => d.function.name === name);
    if (!def) throw new Error(`主 Agent 选用了未注册的工具: ${name}`);
    defs.push(def);
  }

  defs.push(DELEGATE_DEF);
  return defs;
}

/** 执行主 Agent 工具 */
export async function executeMainTool(
  name: string,
  args: Record<string, unknown>,
  userId: string,
  sessionId: string,
  onProgress?: ProgressCallback,
  signal?: AbortSignal
): Promise<unknown> {
  // 全局工具 → 委托给 toolRegistry
  if (SELECTED.includes(name)) {
    if (signal?.aborted) return { error: "aborted" };
    return toolRegistry.execute(name, args, userId);
  }

  // delegate → 启动执行 Agent（会话在父目录下）
  if (name === "delegate") {
    if (signal?.aborted) return { error: "aborted" };
    if (signal?.aborted) return { error: "aborted" };
    return { result: await execAgent(userId, sessionId, String(args.plan), onProgress, signal) };
  }

  return { error: `未知工具 ${name}` };
}
