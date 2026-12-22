/**
 * 注册 topic-agent 使用的长期记忆完整修订工具。
 */

import { UPDATE_MEMORY_DEFINITION } from "../../prompt/tools/memory";

import { toolRegistry, type ToolHandler } from "../../agent/tool-registry";
import { MEMORY_TOOL_MESSAGES } from "../../messages";
import { readMemorySnapshot, writeMemorySections } from "./memory_data_engine/output";

const updateMemoryTool: ToolHandler = {
  definition: UPDATE_MEMORY_DEFINITION,
  async execute(args, userId) {
    if (typeof args.revision !== "string" || typeof args.userPreferences !== "string" || typeof args.longTermFacts !== "string") {
      return { success: false, error: MEMORY_TOOL_MESSAGES.invalidArgs };
    }
    try {
      writeMemorySections(userId, {
        userPreferences: args.userPreferences,
        longTermFacts: args.longTermFacts,
      }, args.revision);
      return { success: true, ...readMemorySnapshot(userId) };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error && error.message === "Memory document changed since read"
          ? MEMORY_TOOL_MESSAGES.staleRevision
          : MEMORY_TOOL_MESSAGES.writeFailed,
      };
    }
  },
};

toolRegistry.register(updateMemoryTool);
