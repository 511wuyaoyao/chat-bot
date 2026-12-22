/**
 * memory 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../agent/tool-registry";

export const UPDATE_MEMORY_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "update_memory",
    "description": "修订当前用户独立的核心长期记忆。当前内容和 revision 已注入系统消息，由你根据对话及当前记忆判断是否写入：稳定偏好归入用户偏好，长期目标、持续计划、稳定背景或长期约束归入长期事实。每条只写一句短句，尽量少用逗号，只保留对未来协助有用的核心信息；必要的不确定性用短语标明，不堆叠对话经过、统计细节或助手尚未被采纳的方案。若核心记忆缺少仍有效的信息，即使知识库条目已经记录或当前对话只是重申，也应补入；已有同义内容则不要重复。只记录有依据的部分，不推断补全，不把计划写成已完成事实。无需用户另行确认。传入系统消息中的 revision 和两个完整分区，保留无关旧内容；版本过期时依据下一轮刷新后的系统消息重新判断。",
    "parameters": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "string",
          "description": "当前系统消息中的长期记忆文档 revision。"
        },
        "userPreferences": {
          "type": "string",
          "description": "用户偏好分区的完整 Markdown 正文，不含一级标题。"
        },
        "longTermFacts": {
          "type": "string",
          "description": "长期事实分区的完整 Markdown 正文，不含一级标题；每条一句短句并尽量少用逗号。"
        }
      },
      "required": [
        "revision",
        "userPreferences",
        "longTermFacts"
      ]
    }
  }
};
