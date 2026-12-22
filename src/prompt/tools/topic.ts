/**
 * topic 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../agent/tool-registry";

export const PUSH_TOPIC_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "push_topic",
    "description": "给当前 user/assistant 对话标注一个可能存在的 topic。已有 topic 也要调用本工具并使用精确 topic 名；新 topic 的持久化由执行层自动处理。persist 三选一：yes=主动跟踪，ask=不确定需询问用户，no=仅标注不跟踪。persist=ask 时必须先调 ask_user 发送确认消息，拿到 message_id 后再传 askMessageId。",
    "parameters": {
      "type": "object",
      "properties": {
        "topic": {
          "type": "string",
          "description": "话题摘要，一句话"
        },
        "source": {
          "type": "string",
          "description": "来源简述"
        },
        "summary": {
          "type": "string",
          "description": "本轮对话核心内容总结（2-3句）"
        },
        "persist": {
          "type": "string",
          "enum": [
            "yes",
            "ask",
            "no"
          ]
        },
        "askMessageId": {
          "type": "integer",
          "description": "ask_user 返回的 message_id"
        }
      },
      "required": [
        "topic",
        "source",
        "summary",
        "persist"
      ]
    }
  }
};

export const ASK_USER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "ask_user",
    "description": "向用户发送确认消息询问是否记录。返回 message_id。仅在 persist=ask 时使用。",
    "parameters": {
      "type": "object",
      "properties": {
        "question": {
          "type": "string",
          "description": "询问内容"
        }
      },
      "required": [
        "question"
      ]
    }
  }
};

export const GET_TOPIC_CONTEXT_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "get_topic_context",
    "description": "按完整 topic 名精确读取话题和历史对话；若名称未精确命中，返回最多 5 个相近话题候选（包括 persist=no），需用候选的完整名称再次查询。不会自动选择候选。",
    "parameters": {
      "type": "object",
      "properties": {
        "topic": {
          "type": "string",
          "description": "优先填写完整 topic 名；只知道关键词时可用于查找候选，获得完整名称后再次查询。"
        },
        "maxSessions": {
          "type": "integer",
          "description": "最多读取多少个 main session；不填使用默认配置。"
        },
        "maxSegments": {
          "type": "integer",
          "description": "最多返回多少段历史对话；不填使用默认配置。"
        }
      },
      "required": [
        "topic"
      ]
    }
  }
};
