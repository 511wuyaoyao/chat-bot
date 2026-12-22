/**
 * delegate 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../agent/tool-registry";

export const DELEGATE_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "delegate",
    "description": "将复杂多步任务委派给执行助理。仅在任务需要多个工具、多个步骤协调时使用。简单操作直接调工具即可，不要委派。",
    "parameters": {
      "type": "object",
      "properties": {
        "plan": {
          "type": "string",
          "description": "执行计划，编号列出每一步做什么，说清目标和涉及的工具思路"
        }
      },
      "required": [
        "plan"
      ]
    }
  }
};
