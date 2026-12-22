/**
 * data 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../agent/tool-registry";

export const ADD_ENTRY_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "add_entry",
    "description": "创建/记录一个新条目。fields 为自由键值对，字段名用中文，值用字符串或数字。常用参考：状态（想做/进行中/已完成/搁置/已看/想去/想学…）、备注、链接、兴趣度（0-100）、进度、重要性（高/中/低）、提醒时间（YYYY-MM-DD HH:mm）、截止时间（YYYY-MM-DD HH:mm）、重复规则（daily:HH:mm | weekly:D:HH:mm，D: 0=周日）。其余字段由你根据内容类型自行决定。",
    "parameters": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "description": "条目标题，必填"
        },
        "topic": {
          "type": "string",
          "description": "该条目归属的话题名，必须与 push_topic 用过的完整话题名完全一致。本轮延续已有话题、或一轮涉及多个话题时都要填；只有本轮刚 push 过这个话题时才可以省略（省略时默认归到本轮最近一次 push_topic 的话题，本轮没有 push 则不记录话题归属）。"
        },
        "folderPath": {
          "type": "string",
          "description": "分类路径，如 娱乐、学习/课程"
        },
        "fileName": {
          "type": "string",
          "description": "文件名（不含 .md），如 电影、日程表"
        },
        "fields": {
          "type": "object",
          "description": "自由键值对，键为中文字段名，值为字符串或数字。如 {\"状态\":\"想看\",\"链接\":\"https://...\",\"兴趣度\":80}"
        }
      },
      "required": [
        "title"
      ]
    }
  }
};
export const ADD_ENTRY_GUIDE = "add_entry 使用原则\nadd_entry 用于记录参考内容（电影、餐厅、书籍、技能等），不是用于创建带 DDL 的任务。\n用户说记一下xxx → add_entry 记录内容。\n用户说明天x点有会议 → create_event 创建日程；用户要求在某个 DDL 前完成事情 → create_task 创建任务；只想记录内容而没有时间安排时使用 add_entry。\nfields 键值对用中文，由你自行决定。状态是普通中文字段，例如 状态：已解决，不使用 checkbox 表达状态。\n常用参考：状态、备注、链接、兴趣度、进度。\n同类条目保持字段一致。folderPath 和 fileName 根据内容分类。";

export const UPDATE_ENTRY_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "update_entry",
    "description": "更新一个条目。通过标题匹配找到条目。fields 为要修改的自由键值对，字段名用中文。如 {\"状态\":\"已完成\",\"备注\":\"看完了\",\"兴趣度\":20}。",
    "parameters": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "description": "条目标题，必填"
        },
        "topic": {
          "type": "string",
          "description": "该条目归属的话题名，必须与 push_topic 用过的完整话题名完全一致。本轮延续已有话题、或一轮涉及多个话题时都要填；只有本轮刚 push 过这个话题时才可以省略（省略时默认归到本轮最近一次 push_topic 的话题，本轮没有 push 则不记录话题归属）。"
        },
        "fields": {
          "type": "object",
          "description": "要修改的键值对，只传需要修改的字段"
        },
        "interestDelta": {
          "type": "number",
          "description": "兴趣度变化值，如 +25、-40、-80。自动从条目的\"兴趣度\"字段加减"
        },
        "newFolder": {
          "type": "string",
          "description": "移动到新分类"
        },
        "newFile": {
          "type": "string",
          "description": "移动到新文件（不含 .md）"
        }
      },
      "required": [
        "title"
      ]
    }
  }
};
export const UPDATE_ENTRY_GUIDE = "update_entry 自定义字段原则\nfields 键值对用中文，只传需要修改的字段；工具会保留旧字段并合并修改。\n状态是唯一权威状态字段，例如 状态：已解决，不使用 checkbox 表达状态。\ninterestDelta 用于增减兴趣度：用户喜欢 +25，不喜欢 -40，标记完成 -80。\n观察用户对话中的偏好：用户反复问某类信息，下次同类条目主动带上对应字段。\n同条目字段保持语义连贯。";

export const DELETE_ENTRY_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "delete_entry",
    "description": "删除一个条目，按标题匹配。不可逆。",
    "parameters": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "description": "条目标题，必填"
        }
      },
      "required": [
        "title"
      ]
    }
  }
};

export const DELETE_FILE_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "delete_file",
    "description": "删除一个 .md 文件（用于清空后的空文件或不再需要的文件）。不可逆。",
    "parameters": {
      "type": "object",
      "properties": {
        "folderPath": {
          "type": "string",
          "description": "文件所在的分类路径，如 娱乐、学习/课程"
        },
        "fileName": {
          "type": "string",
          "description": "文件名，如 电影、自媒体（不含 .md）"
        }
      },
      "required": [
        "folderPath",
        "fileName"
      ]
    }
  }
};

export const CREATE_FOLDER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "create_folder",
    "description": "创建一个新的分类文件夹。会自动生成 README.md 描述文件。",
    "parameters": {
      "type": "object",
      "properties": {
        "folderPath": {
          "type": "string",
          "description": "分类路径，如 娱乐/电影、学习"
        },
        "description": {
          "type": "string",
          "description": "该分类的描述/用途说明"
        }
      },
      "required": [
        "folderPath"
      ]
    }
  }
};

export const DELETE_FOLDER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "delete_folder",
    "description": "删除一个分类文件夹及其所有内容。不可逆。",
    "parameters": {
      "type": "object",
      "properties": {
        "folderPath": {
          "type": "string",
          "description": "要删除的分类路径"
        }
      },
      "required": [
        "folderPath"
      ]
    }
  }
};

export const UPDATE_FOLDER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "update_folder",
    "description": "更新分类：改名 或 修改描述文字。",
    "parameters": {
      "type": "object",
      "properties": {
        "folderPath": {
          "type": "string",
          "description": "当前分类路径"
        },
        "newName": {
          "type": "string",
          "description": "新的分类名称（改名）"
        },
        "description": {
          "type": "string",
          "description": "新的描述文字"
        }
      },
      "required": [
        "folderPath"
      ]
    }
  }
};

export const GET_TREE_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "get_tree",
    "description": "查看用户的数据目录结构。返回树状文本，含文件夹描述、文件条目数、标题预览。",
    "parameters": {
      "type": "object",
      "properties": {}
    }
  }
};

export const GET_ENTRY_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "get_entry",
    "description": "搜索或读取当前用户的知识库。提供 query 时，target=entry 搜索条目，target=file 搜索 Markdown 文件；folderPath/fileName 可限定范围。不提供 query 且给出完整路径时读取原文件。长文件使用 offset 分段读取。",
    "parameters": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "搜索词；提供时执行搜索，省略时读取指定文件"
        },
        "target": {
          "type": "string",
          "enum": [
            "entry",
            "file"
          ],
          "description": "搜索目标；默认 entry"
        },
        "folderPath": {
          "type": "string",
          "description": "文件所在的分类路径，如 娱乐、学习/课程"
        },
        "fileName": {
          "type": "string",
          "description": "文件名，如 电影、自媒体（不含 .md）"
        },
        "limit": {
          "type": "integer",
          "description": "搜索结果数量，默认 5，最多 8"
        },
        "offset": {
          "type": "integer",
          "description": "读取长文件时的起始字符位置，默认 0"
        }
      }
    }
  }
};
