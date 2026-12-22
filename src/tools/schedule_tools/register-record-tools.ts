/**
 * Record 增删改查工具的统一注册入口。
 */

import { toolRegistry } from "../../agent/output";
import { createRecordTool, deleteRecordTool, getRecordsTool, updateRecordTool } from "./record/output";

toolRegistry.register(createRecordTool);
toolRegistry.register(getRecordsTool);
toolRegistry.register(updateRecordTool);
toolRegistry.register(deleteRecordTool);
