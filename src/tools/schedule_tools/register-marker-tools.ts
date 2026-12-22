/**
 * Marker Agent 工具注册入口。
 * Marker 不创建 Reminder、不生成 Delivery，四个工具彼此独立注册。
 */

import { toolRegistry } from "../../agent/tool-registry";
import {
  createMarkerTool,
  deleteMarkerTool,
  getMarkersTool,
  updateMarkerTool,
} from "./marker/output";

toolRegistry.register(createMarkerTool);
toolRegistry.register(getMarkersTool);
toolRegistry.register(updateMarkerTool);
toolRegistry.register(deleteMarkerTool);
