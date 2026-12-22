/**
 * schedule/event 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../../agent/tool-registry";

export const CREATE_EVENT_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "create_event",
    "description": "创建日程事件。timeRules 是实例生成项列表：每项都包含 startAt/endAt 计算边界和 durationMinutes，只有重复项才填写 RFC 5545 rrule。单条重复 rule 必须严格等间隔且每周期只生成一个实例；多个星期几必须拆成多条 rule，重复 rule 不能使用 excludeDates。一次性日程必须只有一个不含 rrule 且 startAt=endAt 的生成项；多个不含 rrule 的项表示多个不规则实例。",
    "parameters": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "description": "日程标题，去除首尾空白后不能为空。"
        },
        "description": {
          "type": "string",
          "description": "Agent 整理后的日程补充说明，可选。"
        },
        "sourceText": {
          "type": "string",
          "description": "创建日程时用户的原始发言，可选；保持原文，不要改写或总结。"
        },
        "location": {
          "type": "string",
          "description": "实体地点、房间名称或线上会议位置，可选。"
        },
        "urgency": {
          "type": "string",
          "enum": [
            "宽松",
            "正常",
            "优先",
            "紧急"
          ],
          "description": "紧急程度，可选；宽松=时间可灵活调整，正常=按计划处理，优先=优先于普通日程，紧急=立即或尽快处理。缺省为正常。"
        },
        "proactiveChat": {
          "type": "boolean",
          "description": "是否开启主动对话，可选，缺省关闭。开启后，每个日程实例到点时助理会主动开口和用户说一句自然的话；说的话围绕该日程展开，方向与内容由 description 引导。"
        },
        "timeRules": {
          "type": "array",
          "minItems": 1,
          "description": "实例生成项列表，各项结果取并集。重复项必须是固定间隔的单一序列；不同星期几拆成不同 rule。一次性日程必须只有一项且不填 rrule；多个不含 rrule 的项表示多个不规则实例。",
          "items": {
            "type": "object",
            "properties": {
              "startAt": {
                "type": "string",
                "description": "规则计算起点，也是 RFC 5545 的 DTSTART。格式 YYYY-MM-DD HH:mm；全天规则可使用 YYYY-MM-DD。"
              },
              "endAt": {
                "type": "string",
                "description": "规则计算终点，使用包含边界。格式必须与 startAt 相同且不得早于 startAt；只限制实例开始时间，不表示实例结束时间。"
              },
              "durationMinutes": {
                "type": "integer",
                "minimum": 1,
                "description": "每个日程实例持续的分钟数，必须大于 0；实例结束时间由实例开始时间加该值动态计算。"
              },
              "rrule": {
                "type": "string",
                "description": "可选 RFC 5545 RRULE 属性串，只支持 MINUTELY/HOURLY/DAILY/WEEKLY 固定间隔单一序列；WEEKLY 的 BYDAY 最多一个星期几，例如 FREQ=WEEKLY;BYDAY=MO。不能使用多日 BYDAY、月度或年度规则；不带 RRULE:、DTSTART 或 DTEND。"
              },
              "excludeDates": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "仅供不含 rrule 的单次生成项使用；重复 rule 不允许 excludeDates，跳过某次需拆分规则。每项格式 YYYY-MM-DD，同一规则内不得重复。"
              }
            },
            "required": [
              "startAt",
              "endAt",
              "durationMinutes"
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
export const CREATE_EVENT_GUIDE = "create_event 标准日历规则说明\n- timeRules 是实例生成项列表，各项结果取并集。每项都包含本项目的计算边界和持续时间，但只有需要重复展开的项才包含 RFC 5545 rrule。\n- startAt 和 endAt 是规则计算的包含边界，不是单个日程实例的起止时间。只有开始时间落在这个范围内的实例才有效。\n- durationMinutes 独立定义每个实例的持续分钟数。实例结束时间等于实例开始时间加 durationMinutes，允许晚于规则的 endAt。\n- 一次性日程：timeRules 必须只有一个单次生成项；该项不填写 rrule，并把 endAt 设置为与 startAt 相同，只在 startAt 生成一个实例。不要用 COUNT=1 伪造重复规则。\n- 重复日程：单条重复 rule 必须是严格等间隔的单一序列，每周期只生成一个实例。支持 FREQ=MINUTELY、HOURLY、DAILY、WEEKLY，可选正整数 INTERVAL、COUNT 和终止边界 UNTIL；WEEKLY 的 BYDAY 最多写一个星期几，其他 BY* 条件不支持。月度、年度不是固定间隔，不能作为 Event 的重复 rule。\n- 多个星期几必须拆成多条 timeRules，例如周一和周三分别写 FREQ=WEEKLY;BYDAY=MO 与 FREQ=WEEKLY;BYDAY=WE，不得写 BYDAY=MO,WE。\n- 重复 rule 不能使用 excludeDates；若要跳过某一次，把该规则拆成跳过日期前后的两条规则。单次生成项仍可使用 excludeDates。\n- rrule 只写重复部分，不要包含 RRULE:、DTSTART 或 DTEND；COUNT 或 UNTIL 与 endAt 同时生效，实例生成在最先达到的限制处停止。\n- 常用 RRULE：每天 FREQ=DAILY；每周一 FREQ=WEEKLY;BYDAY=MO；每两周一 FREQ=WEEKLY;INTERVAL=2;BYDAY=MO；重复 12 次 FREQ=WEEKLY;COUNT=12;BYDAY=MO。\n- 时间、持续时长、计算范围或重复规律不同，就拆成多条 timeRules。\n- 不规则的几个具体日期：每个日期使用一个不带 rrule 的单次生成项；这属于一个 Event 的多个不规则实例，不再叫一次性日程。\n- excludeDates 只填写 YYYY-MM-DD，且只能用于不含 rrule 的单次生成项。\n- 不要提前展开并写入未来的每一次实例；只保存计算边界、持续时间、RRULE 和排除日期。\n- proactiveChat 打开后，每个实例到点时助理会主动开口说一句自然的话，说的话以 description 为方向与内容指引；打开前应确认 description 已写清楚要说什么。缺省关闭；关闭时不写入该字段。";

export const GET_EVENTS_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "get_events",
    "description": "读取当前用户的日程 Event。默认只返回 confirmed（未完成）；status 可选 confirmed、completed、cancelled 或 all。fromDate 与 toDate 必须成对提供 YYYY-MM-DD，按重复规则实际发生的开始日期筛选（两端包含）。返回完整 Event 对象，不展开实例。",
    "parameters": {
      "type": "object",
      "properties": {
        "status": {
          "type": "string",
          "enum": [
            "confirmed",
            "completed",
            "cancelled",
            "all"
          ],
          "description": "业务状态；默认 confirmed，all 表示全部状态。"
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

export const UPDATE_EVENT_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "update_event",
    "description": "按 eventId 局部修改已有日程。未提供的字段保持不变；timeRules 提供后会整体替换，重复 rule 必须固定间隔且每周期一个实例，不能使用 excludeDates；description/location 传 null 可清除；取消日程应优先把 status 改为 cancelled，而不是删除。",
    "parameters": {
      "type": "object",
      "properties": {
        "eventId": {
          "type": "string",
          "description": "要修改的 Event ID。"
        },
        "title": {
          "type": "string",
          "description": "新的日程标题，去除首尾空白后不能为空。"
        },
        "description": {
          "type": [
            "string",
            "null"
          ],
          "description": "新的补充说明；传 null 或空字符串可清除。"
        },
        "location": {
          "type": [
            "string",
            "null"
          ],
          "description": "新的实体地点、房间名称或线上会议位置；传 null 或空字符串可清除。"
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
            "confirmed",
            "completed",
            "cancelled"
          ],
          "description": "新的业务状态：有效、明确完成或取消。"
        },
        "timeRules": {
          "type": "array",
          "minItems": 1,
          "description": "替换后的完整实例生成项列表，各项结果取并集；不含 rrule 的项生成单个实例，且不会与原列表合并。",
          "items": {
            "type": "object",
            "properties": {
              "startAt": {
                "type": "string",
                "description": "规则计算起点，格式 YYYY-MM-DD HH:mm；全天规则可使用 YYYY-MM-DD。"
              },
              "endAt": {
                "type": "string",
                "description": "规则计算的包含终点，格式必须与 startAt 相同且不得早于 startAt。"
              },
              "durationMinutes": {
                "type": "integer",
                "minimum": 1,
                "description": "每个实例持续的分钟数，与规则 endAt 无关。"
              },
              "rrule": {
                "type": "string",
                "description": "可选 RFC 5545 RRULE 属性串，只支持固定间隔的单一序列：MINUTELY/HOURLY/DAILY/WEEKLY；WEEKLY 的 BYDAY 最多一个星期几。"
              },
              "excludeDates": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "只允许用于不含 rrule 的单次生成项；重复 rule 不允许排除日期。每项格式 YYYY-MM-DD。"
              }
            },
            "required": [
              "startAt",
              "endAt",
              "durationMinutes"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "eventId"
      ]
    }
  }
};
export const UPDATE_EVENT_GUIDE = "update_event 日程修改说明\n- 必须使用 eventId 指定已有 Event；eventId、createdAt 和 sourceText 都不可修改。\n- 只提供确实要改变的字段；未提供的字段保持原值。\n- description 和 location 传 null 或空字符串时会清除该字段。\n- timeRules 只要提供就会整体替换原规则列表，不会与旧规则逐项合并；修改单条规则时也必须提交修改后的完整列表。\n- timeRules 的计算逻辑与 create_event 相同：各项取并集，startAt/endAt 是实例开始时间的包含边界，durationMinutes 是每个实例的持续分钟数。\n- 不包含 rrule 的生成项只在 startAt 生成一个实例；重复 rule 与 create_event 使用相同约束：固定间隔、每周期一个实例、每周最多一个 BYDAY，且不能使用 excludeDates。\n- status 只表示业务状态：confirmed=有效，completed=明确完成，cancelled=取消。时间经过不会自动把状态改成 completed。\n- 需要取消但保留历史记录时把 status 改为 cancelled；只有明确要求永久移除数据时才使用 delete_event。\n- proactiveChat 传 true 打开、传 false 或 null 关闭；关闭后该字段不保留。打开后每个实例到点助理都会主动开口，description 是这次开口方向的主要依据。";

export const DELETE_EVENT_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "delete_event",
    "description": "按 eventId 永久删除整个日程及其全部规则。仅在用户明确要求彻底移除时使用；取消日程应改为 cancelled，排除单次实例应修改 excludeDates。",
    "parameters": {
      "type": "object",
      "properties": {
        "eventId": {
          "type": "string",
          "description": "要永久删除的 Event ID。"
        }
      },
      "required": [
        "eventId"
      ]
    }
  }
};
export const DELETE_EVENT_GUIDE = "delete_event 日程删除说明\n- 按 eventId 从 events.json 中永久删除整个 Event，包括它的全部时间规则。\n- 删除不可逆，且不会只删除某一次重复实例。\n- 用户只是取消日程但仍需保留历史时，不要删除；应使用 update_event 将 status 改为 cancelled。\n- 用户只想排除重复日程中的某一天时，不要删除整个 Event；应使用 update_event 把该日期加入对应规则的 excludeDates。";

