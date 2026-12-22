/**
 * ask_user 工具 — 向用户发送确认消息
 * 注册到全局工具目录，由 Topic Agent 选用执行
 * 实际发送由 Topic Agent 注入的 sendMessage 回调完成
 */

import { ASK_USER_DEFINITION } from "../../prompt/tools/topic";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";

function askUserTool(): ToolHandler {
  return {
    definition: ASK_USER_DEFINITION,
    async execute(args: Record<string, unknown>) {
      // 实际发送由 Topic Agent 在执行时覆盖
      return { message_id: null, note: "ask_user 需在 Topic Agent 上下文中执行" };
    },
  };
}

toolRegistry.register(askUserTool());
