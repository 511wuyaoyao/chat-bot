/**
 * Reminder Agent 工具注册入口；删除仅通过宿主级联函数执行。
 */

import { toolRegistry } from "../../agent/tool-registry";
import { createReminderAgentTool, getRemindersTool, updateReminderTool, getTopRemindersTool } from "./reminder/output";

import { getDeliveriesTool, updateDeliveryTool } from "./delivery-tools";

toolRegistry.register(getDeliveriesTool);
toolRegistry.register(updateDeliveryTool);
toolRegistry.register(createReminderAgentTool);
toolRegistry.register(getRemindersTool);
toolRegistry.register(updateReminderTool);
toolRegistry.register(getTopRemindersTool);
