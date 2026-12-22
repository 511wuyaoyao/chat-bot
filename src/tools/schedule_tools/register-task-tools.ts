/**
 * Task Agent 工具注册入口。
 * Task 工具注册入口；Reminder 的 Agent 工具由 register-reminder-tools.ts 注册。
 */

import { toolRegistry } from "../../agent/tool-registry";
import { createTaskTool, deleteTaskTool, getTasksTool, updateTaskTool } from "./task/output";

toolRegistry.register(createTaskTool);
toolRegistry.register(getTasksTool);
toolRegistry.register(updateTaskTool);
toolRegistry.register(deleteTaskTool);
