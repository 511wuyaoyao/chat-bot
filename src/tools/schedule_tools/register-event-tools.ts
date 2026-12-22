/**
 * Event Agent 工具注册入口。
 * 只负责把已定义的 Event 创建、读取、修改和删除处理器加入全局工具目录。
 */

import { toolRegistry } from "../../agent/tool-registry";
import {
  createEventTool,
  deleteEventTool,
  getEventsTool,
  updateEventTool,
} from "./event/output";

toolRegistry.register(createEventTool);
toolRegistry.register(getEventsTool);
toolRegistry.register(updateEventTool);
toolRegistry.register(deleteEventTool);
