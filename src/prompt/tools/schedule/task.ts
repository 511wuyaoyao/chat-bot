/**
 * schedule/task 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../../agent/tool-registry";

export const CREATE_TASK_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "create_task",
    "description": "创建需要用户完成的任务。timeRules 描述任务 DDL；一次性任务使用一个不含 rrule 且 startAt=endAt 的生成项，周期任务使用 RFC 5545 rrule。",
    "parameters": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "description": "任务标题，去除首尾空白后不能为空。"
        },
        "description": {
          "type": "string",
          "description": "Agent 整理后的任务补充说明，可选。"
        },
        "sourceText": {
          "type": "string",
          "description": "创建任务时用户的原始发言，可选。"
        },
        "location": {
          "type": "string",
          "description": "任务发生地点或线上位置，可选。"
        },
        "urgency": {
          "type": "string",
          "enum": [
            "宽松",
            "正常",
            "优先",
            "紧急"
          ],
          "description": "任务紧急程度，可选，缺省为正常。"
        },
        "proactiveChat": {
          "type": "boolean",
          "description": "是否开启主动对话，可选，缺省关闭。开启后，任务 DDL 到点时助理会主动开口和用户说一句自然的话（例如提醒截止或询问进展）；说的话围绕该任务展开，方向与内容由 description 引导。"
        },
        "timeRules": {
          "type": "array",
          "minItems": 1,
          "description": "任务 DDL 实例生成项列表。",
          "items": {
            "type": "object",
            "properties": {
              "startAt": {
                "type": "string",
                "description": "规则起点和首个 DDL，格式 YYYY-MM-DD HH:mm 或 YYYY-MM-DD。"
              },
              "endAt": {
                "type": "string",
                "description": "规则计算终点，格式必须与 startAt 相同。"
              },
              "rrule": {
                "type": "string",
                "description": "可选 RFC 5545 RRULE 属性串，不带 RRULE:。"
              },
              "excludeDates": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "可选排除日期，每项格式 YYYY-MM-DD。"
              }
            },
            "required": [
              "startAt",
              "endAt"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "title",
        "timeRules"
      ]
    }
  }
};
export const CREATE_TASK_GUIDE = "create_task 标准任务规则说明\n- timeRules 是任务 DDL 实例生成项列表，各项结果取并集。\n- 一次性任务只有一个不含 rrule 的生成项，并令 startAt=endAt。\n- 重复任务使用 RFC 5545 rrule；rrule 只写重复部分，不包含 RRULE:、DTSTART 或 DTEND。\n- 多个不规则 DDL 使用多条不含 rrule 的 timeRules，不要提前展开周期实例。\n- excludeDates 使用 YYYY-MM-DD，排除对应自然日的任务实例。\n- proactiveChat 打开后，每个任务实例（DDL）到点时助理会主动开口说一句自然的话（提醒或询问进展），说的话以 description 为方向与内容指引。缺省关闭；关闭时不写入该字段。";

export const GET_TASKS_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "get_tasks",
    "description": "读取当前用户的任务 Task。默认只返回 pending（未完成）；status 可选 pending、completed、cancelled 或 all。fromDate 与 toDate 必须成对提供 YYYY-MM-DD，按重复规则实际发生的开始日期筛选（两端包含）。返回完整 Task 对象，不展开实例。",
    "parameters": {
      "type": "object",
      "properties": {
        "status": {
          "type": "string",
          "enum": [
            "pending",
            "completed",
            "cancelled",
            "all"
          ],
          "description": "业务状态；默认 pending，all 表示全部状态。"
        },
        "fromDate": {
          "type": "string",
          "description": "查询起始自然日 YYYY-MM-DD；必须与 toDate 同时提供。"
        },
        "toDate": {
          "type": "string",
          "description": "查询结束自然日 YYYY-MM-DD；必须与 fromDate 同时提供。"
        }
      }
    }
  }
};

export const UPDATE_TASK_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "update_task",
    "description": "按 taskId 局部修改已有任务。未提供的字段保持不变；timeRules 提供后会整体替换，重复规则使用 RFC 5545 rrule；description/location 传 null 可清除；取消任务应优先把 status 改为 cancelled，而不是删除。",
    "parameters": {
      "type": "object",
      "properties": {
        "taskId": {
          "type": "string",
          "description": "要修改的 Task ID。"
        },
        "title": {
          "type": "string",
          "description": "新的任务标题，去除首尾空白后不能为空。"
        },
        "description": {
          "type": [
            "string",
            "null"
          ],
          "description": "新的任务补充说明；传 null 或空字符串可清除。"
        },
        "location": {
          "type": [
            "string",
            "null"
          ],
          "description": "新的任务发生地点或线上位置；传 null 或空字符串可清除。"
        },
        "urgency": {
          "type": "string",
          "enum": [
            "宽松",
            "正常",
            "优先",
            "紧急"
          ],
          "description": "新的紧急程度。"
        },
        "proactiveChat": {
          "type": [
            "boolean",
            "null"
          ],
          "description": "新的主动对话开关：true 开启，false 或 null 关闭（关闭后不保留该字段）。"
        },
        "status": {
          "type": "string",
          "enum": [
            "pending",
            "completed",
            "cancelled"
          ],
          "description": "新的业务状态：仍需处理、明确完成或取消。"
        },
        "timeRules": {
          "type": "array",
          "minItems": 1,
          "description": "替换后的完整 DDL 实例生成项列表，各项结果取并集；不含 rrule 的项生成单个实例，且不会与原列表合并。",
          "items": {
            "type": "object",
            "properties": {
              "startAt": {
                "type": "string",
                "description": "规则起点和首个 DDL，格式 YYYY-MM-DD HH:mm 或 YYYY-MM-DD。"
              },
              "endAt": {
                "type": "string",
                "description": "规则计算终点，格式必须与 startAt 相同且不得早于 startAt。"
              },
              "rrule": {
                "type": "string",
                "description": "可选 RFC 5545 RRULE 属性串，不带 RRULE:。"
              },
              "excludeDates": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "可选排除日期，每项格式 YYYY-MM-DD。"
              }
            },
            "required": [
              "startAt",
              "endAt"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "taskId"
      ]
    }
  }
};
export const UPDATE_TASK_GUIDE = "update_task 任务修改说明\n- 必须使用 taskId 指定已有 Task；taskId、createdAt 和 sourceText 都不可修改。\n- 只提供确实要改变的字段；未提供的字段保持原值。\n- description 和 location 传 null 或空字符串时会清除该字段。\n- timeRules 只要提供就会整体替换原规则列表，不会与旧规则逐项合并；修改单条规则时也必须提交修改后的完整列表。\n- timeRules 的计算逻辑与 create_task 相同：各项取并集，startAt/endAt 是任务实例（DDL）的包含边界；Task 实例没有持续时间。\n- 不包含 rrule 的生成项只在 startAt 生成一个实例；重复规则使用 RFC 5545 rrule，只写重复部分，不包含 RRULE:、DTSTART 或 DTEND。\n- status 只表示业务状态：pending=仍需处理，completed=明确完成，cancelled=取消。时间经过不会自动把状态改成 completed。\n- 需要取消但保留历史记录时把 status 改为 cancelled；只有明确要求永久移除数据时才使用 delete_task。\n- proactiveChat 传 true 打开、传 false 或 null 关闭；关闭后该字段不保留。打开后每个任务实例（DDL）到点助理都会主动开口，description 是这次开口方向的主要依据。";

export const DELETE_TASK_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "delete_task",
    "description": "按 taskId 永久删除整个任务及其全部规则，并清理关联数据。仅在用户明确要求彻底移除时使用；取消任务应改为 cancelled，排除单次实例应修改 excludeDates。",
    "parameters": {
      "type": "object",
      "properties": {
        "taskId": {
          "type": "string",
          "description": "要永久删除的 Task ID。"
        }
      },
      "required": [
        "taskId"
      ]
    }
  }
};
export const DELETE_TASK_GUIDE = "delete_task 任务删除说明\n- 按 taskId 从 tasks.json 中永久删除整个 Task，包括它的全部时间规则。\n- 删除不可逆，且不会只删除某一次重复实例。\n- 用户只是取消任务但仍需保留历史时，不要删除；应使用 update_task 将 status 改为 cancelled。\n- 用户只想排除重复任务中的某一天时，不要删除整个 Task；应使用 update_task 把该日期加入对应规则的 excludeDates。";
