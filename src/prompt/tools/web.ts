/**
 * web 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../agent/tool-registry";

export const DEEPSEEK_WEB_SEARCH_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "deepseek_web_search",
    "description": "使用 DeepSeek 服务端搜索获取实时信息并总结。适合主对话中需要结合上下文的联网回答。",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "搜索需求或问题。如 '深圳今天天气'、'这个 API 免费吗'"
        },
        "context": {
          "type": "string",
          "description": "可选的简短对话上下文，用于消解 '这个 API'、'它' 等指代。不要传整段长历史。"
        }
      },
      "required": [
        "query"
      ]
    }
  }
};

export const TAVILY_SEARCH_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "tavily_search",
    "description": "使用 Tavily 进行联网搜索，可返回网页结果和关联图片。适合需要来源链接、实时资料、或用户要求搜索时附带图片的场景。",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "搜索关键词或问题。如 'Tavily API 图片搜索'、'赛博朋克城市参考图'"
        },
        "includeImages": {
          "type": "boolean",
          "description": "是否返回关联图片。用户要求找图、参考图、配图时设为 true。"
        },
        "maxResults": {
          "type": "number",
          "description": "最多返回网页结果数量，默认 5，最大 10。"
        },
        "searchDepth": {
          "type": "string",
          "enum": [
            "basic",
            "advanced"
          ],
          "description": "搜索深度，默认 basic。复杂调研可用 advanced。"
        },
        "topic": {
          "type": "string",
          "enum": [
            "general",
            "news"
          ],
          "description": "搜索主题，默认 general。新闻类实时问题可用 news。"
        }
      },
      "required": [
        "query"
      ]
    }
  }
};
