/**
 * schedule/record 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../../agent/tool-registry";

export const CREATE_RECORD_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "create_record",
    "description": "用 Record 标记已发生的活动时段，不创建待办或提醒，填写 category：sleep 睡眠、exercise 正式运动、other 其他。每条记录必须有可信的起止时刻；可依据消息时间和可靠时长反推，标记 approximate。缺少任一时刻的可靠依据时先核实，不得只存日期或编造时间。",
    "parameters": {
      "type": "object",
      "properties": {
        "activity": {
          "type": "string",
          "description": "具体行为名称，例如睡觉、看电影、运动；不能为空。"
        },
        "category": {
          "type": "string",
          "enum": [
            "sleep",
            "exercise",
            "other"
          ],
          "description": "行为类别：sleep 睡眠；exercise 正式运动；other 其他已发生行为。具体名称继续填写 activity。"
        },
        "description": {
          "type": "string",
          "description": "可选的行为细节。"
        },
        "occurredOn": {
          "type": "string",
          "description": "行为开始的自然日 YYYY-MM-DD，必须与 startAt 的日期一致。"
        },
        "startAt": {
          "type": "string",
          "description": "必填，起始时刻 YYYY-MM-DD HH:mm；可由可信时长反推，不得编造。"
        },
        "endAt": {
          "type": "string",
          "description": "必填，结束时刻 YYYY-MM-DD HH:mm，必须晚于 startAt。"
        },
        "timeAccuracy": {
          "type": "string",
          "enum": [
            "approximate",
            "exact"
          ],
          "description": "approximate 时段经可靠线索推算；exact 起止时刻都有明确依据。"
        },
        "origin": {
          "type": "string",
          "enum": [
            "user_requested",
            "user_stated",
            "agent_inferred",
            "device_observed"
          ],
          "description": "user_requested 用户要求记录；user_stated 用户陈述经历；agent_inferred AI 推断；device_observed 设备观测。"
        },
        "evidence": {
          "type": "string",
          "description": "原始发言片段或观测摘要，不能为空；时间经反推时注明片长及来源。"
        },
        "sourceRef": {
          "type": "string",
          "description": "可选的来源消息 ID 或设备观测 ID。"
        },
        "verificationStatus": {
          "type": "string",
          "enum": [
            "unverified",
            "confirmed",
            "rejected"
          ],
          "description": "unverified 待确认；confirmed 已确认；rejected 已否定。AI 推断创建时不能直接 confirmed；设备观测默认 confirmed。非自动同步的设备数据有疑点时可显式设为 unverified。"
        }
      },
      "required": [
        "activity",
        "category",
        "occurredOn",
        "startAt",
        "endAt",
        "origin",
        "evidence"
      ]
    }
  }
};
export const CREATE_RECORD_GUIDE = "create_record 时段记录规则说明\n- 主动从每轮对话识别已发生的活动；用户不必明确说“记录”。只要有足够线索，就判断是否调用 create_record，而不是被动等待指令。每条记录只表示一次已发生的行为；未来计划使用 Event 或 Task。\n- origin 分别为 user_requested（用户要求记录）、user_stated（用户陈述经历）、agent_inferred（AI 从对话推断）、device_observed（设备观测）。行为是否规律不决定 origin。\n- category 必填：sleep 表示睡眠，exercise 表示正式运动，other 表示其他已发生行为；activity 仍写具体名称（如户外骑行），不要用名称或来源代替类别。\n- “我刚看完某电影”属于用户陈述已发生行为，origin=user_stated；开始时刻即使由片长反推，也不把整个行为的 origin 改成 agent_inferred。只有行为本身是推断时才用 agent_inferred。\n- 对“刚看完”：可把当时的消息时间作为近似 endAt。若电影片长已由用户提供、已有可信资料或工具查询核实，则用 endAt 减去片长反推 startAt，并设 timeAccuracy=approximate。片长有多个版本时先确认对应版本；查不到可靠片长时先核实或询问，不创建没有完整时段的记录。不能把放映前广告、暂停或片尾停留时间当成已知。\n- evidence 必须写可回溯的原始发言片段或观测摘要；时间经过推算时，补充片长及其依据。不能仅写“AI 认为”。sourceRef 有稳定消息或观测 ID 时填写。\n- AI 推断创建时只能为 unverified；设备观测创建时默认为 confirmed，但仍须保留观测证据与时间精度。非自动同步的设备数据本身有疑点时可显式设为 unverified；mihealth 自动同步的记录统一为 confirmed。用户明确否定时用 update_record 改为 rejected。\n- 创建时必须同时填写 startAt 和 endAt，endAt 晚于 startAt，occurredOn 取开始日期；用 approximate 或 exact 标明精度。只有日期或单侧时刻时先核实时间，不创建 Record，也不要编造缺失时刻。\n- 不要根据无数据、低步数或日程计划直接断定用户睡觉、看电影或完成运动。";

export const GET_RECORDS_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "get_records",
    "description": "读取用户的时段记录，可按记录 ID、发生日期、行为类别、来源和确认状态筛选；返回一次实际行为及其证据，不展开日历实例。",
    "parameters": {
      "type": "object",
      "properties": {
        "recordId": {
          "type": "string",
          "description": "时段记录的稳定 ID。"
        },
        "category": {
          "type": "string",
          "enum": [
            "sleep",
            "exercise",
            "other"
          ],
          "description": "行为类别：sleep 睡眠；exercise 正式运动；other 其他已发生行为。具体名称继续填写 activity。"
        },
        "fromDate": {
          "type": "string",
          "description": "查询起始自然日 YYYY-MM-DD，与 toDate 同时提供。"
        },
        "toDate": {
          "type": "string",
          "description": "查询结束自然日 YYYY-MM-DD，与 fromDate 同时提供。"
        },
        "origin": {
          "type": "string",
          "enum": [
            "user_requested",
            "user_stated",
            "agent_inferred",
            "device_observed"
          ],
          "description": "user_requested 用户要求记录；user_stated 用户陈述经历；agent_inferred AI 推断；device_observed 设备观测。"
        },
        "verificationStatus": {
          "type": "string",
          "enum": [
            "unverified",
            "confirmed",
            "rejected"
          ],
          "description": "unverified 待确认；confirmed 已确认；rejected 已否定。AI 推断创建时不能直接 confirmed；设备观测默认 confirmed。非自动同步的设备数据有疑点时可显式设为 unverified。"
        }
      }
    }
  }
};

export const UPDATE_RECORD_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "update_record",
    "description": "按 recordId 局部修改时段记录，包括 category 行为类别。仅根据新证据或用户反馈修改；确认或否定推断时更新 verificationStatus，修改 origin 时必须同时更新 evidence。",
    "parameters": {
      "type": "object",
      "properties": {
        "recordId": {
          "type": "string",
          "description": "时段记录的稳定 ID。"
        },
        "activity": {
          "type": "string",
          "description": "具体行为名称，例如睡觉、看电影、运动；不能为空。"
        },
        "category": {
          "type": "string",
          "enum": [
            "sleep",
            "exercise",
            "other"
          ],
          "description": "行为类别：sleep 睡眠；exercise 正式运动；other 其他已发生行为。具体名称继续填写 activity。"
        },
        "description": {
          "type": [
            "string",
            "null"
          ],
          "description": "可选的行为细节。"
        },
        "occurredOn": {
          "type": "string",
          "description": "行为开始的自然日 YYYY-MM-DD，必须与 startAt 的日期一致。"
        },
        "startAt": {
          "type": [
            "string",
            "null"
          ],
          "description": "必填，起始时刻 YYYY-MM-DD HH:mm；可由可信时长反推，不得编造。"
        },
        "endAt": {
          "type": [
            "string",
            "null"
          ],
          "description": "必填，结束时刻 YYYY-MM-DD HH:mm，必须晚于 startAt。"
        },
        "timeAccuracy": {
          "type": "string",
          "enum": [
            "approximate",
            "exact"
          ],
          "description": "approximate 时段经可靠线索推算；exact 起止时刻都有明确依据。"
        },
        "origin": {
          "type": "string",
          "enum": [
            "user_requested",
            "user_stated",
            "agent_inferred",
            "device_observed"
          ],
          "description": "user_requested 用户要求记录；user_stated 用户陈述经历；agent_inferred AI 推断；device_observed 设备观测。"
        },
        "evidence": {
          "type": "string",
          "description": "原始发言片段或观测摘要，不能为空；时间经反推时注明片长及来源。"
        },
        "sourceRef": {
          "type": [
            "string",
            "null"
          ],
          "description": "可选的来源消息 ID 或设备观测 ID。"
        },
        "verificationStatus": {
          "type": "string",
          "enum": [
            "unverified",
            "confirmed",
            "rejected"
          ],
          "description": "unverified 待确认；confirmed 已确认；rejected 已否定。AI 推断创建时不能直接 confirmed；设备观测默认 confirmed。非自动同步的设备数据有疑点时可显式设为 unverified。"
        }
      },
      "required": [
        "recordId"
      ]
    }
  }
};

export const DELETE_RECORD_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "delete_record",
    "description": "按 recordId 永久删除一条时段记录；仅在用户要求删除或该记录应移除时使用。",
    "parameters": {
      "type": "object",
      "properties": {
        "recordId": {
          "type": "string",
          "description": "时段记录的稳定 ID。"
        }
      },
      "required": [
        "recordId"
      ]
    }
  }
};
