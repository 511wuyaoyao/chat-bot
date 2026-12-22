/**
 * schedule/reminder 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../../agent/tool-registry";

export const REMINDER_MODEL_GUIDE = `提醒周期与模型选择
- 创建 Task / Event 时系统会自动建立供终极 Delivery 使用的内部默认 Reminder；这只是到期标记的关联，不表示已设置事前提醒。对用户可见的语义 Reminder，只要事项在发生或截止前有提醒价值，就应配置；只有完全没有事前提醒必要时才不配置。不要再以“必须是重要事项”为门槛。timeRules 只描述事项何时发生、多久重复，不代表事前提醒策略。
- progress_checkin.targetIntervalDays 表示多久询问一次尚未解决目标的进展，不表示事项重复周期；不要从 RRULE、标题里的“每周”直接照抄这个数值。只有用户确实需要跨实例的进展、准备或结果跟进时才选 progress_checkin，并根据该目标期望的进展节奏设周期。
- 用户说“每周做 X”时，应设置 Task / Event 的每周 timeRules；说“每周问 X 的进展”时，才考虑 7 天的 progress_checkin。“每周提醒做 X”表达主动执行提醒需求，不能仅凭 timeRules 声称已满足；若需到点主动开口，可设置宿主的 proactiveChat 并用 description 指明开口方向，但到点开口不算事前 Reminder。一次性事项也不能只因存在 DDL 就自动添加进展跟进。
- 目前 deadline_delivery 只适用于 Task 截止前交付，progress_checkin 只适用于尚未解决目标的进展跟进。普通 Event 的单纯事前提醒尚无适配模型；不能用 progress_checkin 冒充，也不能声称已配置这种提醒。遇到该需求，应如实说明当前能力缺口。
- 查询 Reminder 时优先用 reminderId 或 ownerId 定点定位；不知道 ID 时用 ownerTitle 精确查询，同名时附 ownerType 区分。不传筛选条件的 get_reminders 返回全量，结果可能截断，不得凭截断结果断言“只有这些”或“全部都有”。
- get_top_reminders 按当前时间取最高分的 n 份语义提醒；进入结果即影响下一轮排序，但不代表消息已发送或 Delivery 已完成。语义模型尚未接入自动发送。`;

export const GET_TOP_REMINDERS_DEFINITION: ToolDefinition = {
  type: "function",
  function: {
    name: "get_top_reminders",
    description: "从当前用户未来一年内的有效 Task/Event 实例中取当前评分最高的 n 份语义 Reminder。结果中的每份 Reminder 会记一次进入结果，短时间内再次查询时其排序分会降低；这不是发送确认，也不更改 Delivery 状态。不返回已完成、已取消或逾期实例。进展模型暂以 Reminder 创建时间为周期锚点。",
    parameters: {
      type: "object",
      properties: {
        n: { type: "integer", minimum: 1, maximum: 5, description: "本次取分数最高的多少份提醒，1 至 5。每份 Reminder 只评估最近一个有效实例。" },
      },
      required: ["n"],
    },
  },
};

export const CREATE_REMINDER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "create_reminder",
    "description": "为已有 Task 或 Event 配置事前提醒的语义模型。只要事项发生或截止前有提醒价值，就应配置；完全没有事前提醒必要时不配置。内部默认 Reminder 只关联到期标记，不算已设置事前提醒。progress_checkin 只用于进展跟进，deadline_delivery 只用于 Task 截止交付；普通 Event 的单纯提前提醒当前没有适配模型。配置保存不代表已接入自动发送。",
    "parameters": {
      "type": "object",
      "properties": {
        "ownerType": {
          "type": "string",
          "enum": [
            "task",
            "event"
          ],
          "description": "宿主类型：task 或 event。"
        },
        "ownerId": {
          "type": "string",
          "description": "已有 Task 或 Event 的 ID。"
        },
        "focus": {
          "type": "string",
          "description": "这份 Reminder 关注的事项，不能为空。"
        },
        "enabled": {
          "type": "boolean",
          "description": "是否启用这份语义 Reminder 配置。"
        },
        "models": {
          "type": "array",
          "minItems": 1,
          "maxItems": 2,
          "description": "完整的模型列表，每种类型最多一个。progress_checkin 需要 targetIntervalDays、flexDays、escalationFactor、urgencyMultiplier；deadline_delivery 需要 attentionWindowDays、urgencyMultiplier，且只适用于 Task。",
          "items": {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "progress_checkin",
                  "deadline_delivery"
                ]
              },
              "targetIntervalDays": {
                "type": "number",
                "description": "期望询问尚未解决目标进展的间隔天数；不得机械照抄 Task/Event 的重复周期。"
              },
              "flexDays": {
                "type": "number",
                "description": "标准跟进日前后各延伸的天数，必须 >0 且 <targetIntervalDays；例如目标第 7 天、此值 2，则第 5–9 天为候选窗口，并非每 2 天提醒。",
                "exclusiveMinimum": 0
              },
              "escalationFactor": {
                "type": "number",
                "description": "窗口后分数走势：0 平稳；0–0.5 减速增长；0.5 匀速；0.5–1 加速增长；1 在窗口末端进入 forced 边界，不代表已发送。",
                "minimum": 0,
                "maximum": 1
              },
              "attentionWindowDays": {
                "type": "number"
              },
              "urgencyMultiplier": {
                "type": "number",
                "description": "正数，乘在本模型最终时间需求分上；1 不变、2 翻倍、0.5 减半。不改变候选窗口、周期或实际发送次数。",
                "exclusiveMinimum": 0
              }
            },
            "required": [
              "type",
              "urgencyMultiplier"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "ownerType",
        "ownerId",
        "focus",
        "models"
      ]
    }
  }
};

export const GET_DELIVERIES_DEFINITION: ToolDefinition = {
  type: "function", function: {
    name: "get_deliveries",
    description: "查询当前用户在指定日期内已生成的日程或任务实例及真实 deliveryId，包括已完成、明确未完成和待处理状态。可按宿主筛选。仅返回已生成的终极交付，未生成不代表没有安排。多条匹配时先明确用户指哪一次。",
    parameters: { type: "object", required: ["date"], properties: {
      date: { type: "string", description: "本地日期 YYYY-MM-DD" },
      ownerType: { type: "string", enum: ["task", "event"] },
      ownerId: { type: "string" }, ownerTitle: { type: "string", description: "精确标题" },
    } },
  },
};

export const UPDATE_DELIVERY_DEFINITION: ToolDefinition = {
  type: "function", function: {
    name: "update_delivery",
    description: "每次只处理一个日程或任务实例。先用 get_deliveries 或 get_top_reminders 获取真实 deliveryId，不得构造。用户确认完成，或已确认的物理事实能唯一匹配且满足完成条件时，用 complete 完成本次。reopen 撤销完成并恢复待处理；mark_incomplete 仅用于用户明确确认某次周期事项没做，记录为终态未完成；postpone 推迟本次，skip 跳过本次计划。推迟后用返回的新 ID。保持后续周期不变。修改标题、规则或结束整个系列用 update_task 或 update_event。",
    parameters: { type: "object", required: ["deliveryId", "action"], properties: {
      deliveryId: { type: "string" },
      action: { type: "string", enum: ["complete", "reopen", "mark_incomplete", "postpone", "skip", "correct_actual_time"] },
      actualAt: { type: "string", description: "定时 Event 或 Task 实际定位时间 YYYY-MM-DD HH:mm。complete 可选，correct_actual_time 校准已完成实例时必填。全天事项不填。" },
      timeAccuracy: { type: "string", enum: ["exact", "inferred"], description: "仅配合 actualAt。明确时间用 exact，推断用 inferred。" },
      targetAt: { type: "string", description: "仅推迟时必填，晚于原计划及现在。全天用 YYYY-MM-DD，定时用 YYYY-MM-DD HH:mm。" },
      reason: { type: "string", description: "用户明确说明的原因，可省略，不猜测。" },
    } },
  },
};

export const GET_REMINDERS_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "get_reminders",
    "description": "查询当前用户已配置的语义 Reminder。优先按 reminderId、ownerId 定点查询；不知道 ID 时用 ownerTitle 精确查询，可附 ownerType 区分同名宿主。不传筛选条件返回全量已配置记录，可能因工具结果长度限制被截断。",
    "parameters": {
      "type": "object",
      "properties": {
        "ownerType": {
          "type": "string",
          "enum": [
            "task",
            "event"
          ],
          "description": "宿主类型：task 或 event。"
        },
        "ownerId": {
          "type": "string",
          "description": "已有 Task 或 Event 的 ID。"
        },
        "ownerTitle": {
          "type": "string",
          "description": "宿主 Task 或 Event 的精确标题；同名时附 ownerType，可能返回多条。"
        },
        "reminderId": {
          "type": "string",
          "description": "要查询的 Reminder ID。"
        }
      }
    }
  }
};

export const UPDATE_REMINDER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "update_reminder",
    "description": "按 reminderId 修改已配置的 Reminder；只提交要修改的字段，models 提供后整体替换。progress_checkin 的跟进周期与宿主重复周期含义不同，修改前先判断是否仍需独立问进展。",
    "parameters": {
      "type": "object",
      "properties": {
        "reminderId": {
          "type": "string",
          "description": "要修改的已配置 Reminder ID。"
        },
        "focus": {
          "type": "string",
          "description": "这份 Reminder 关注的事项，不能为空。"
        },
        "enabled": {
          "type": "boolean",
          "description": "是否启用这份语义 Reminder 配置。"
        },
        "models": {
          "type": "array",
          "minItems": 1,
          "maxItems": 2,
          "description": "完整的模型列表，每种类型最多一个。progress_checkin 需要 targetIntervalDays、flexDays、escalationFactor、urgencyMultiplier；deadline_delivery 需要 attentionWindowDays、urgencyMultiplier，且只适用于 Task。",
          "items": {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "progress_checkin",
                  "deadline_delivery"
                ]
              },
              "targetIntervalDays": {
                "type": "number",
                "description": "期望询问尚未解决目标进展的间隔天数；不得机械照抄 Task/Event 的重复周期。"
              },
              "flexDays": {
                "type": "number",
                "description": "标准跟进日前后各延伸的天数，必须 >0 且 <targetIntervalDays；例如目标第 7 天、此值 2，则第 5–9 天为候选窗口，并非每 2 天提醒。",
                "exclusiveMinimum": 0
              },
              "escalationFactor": {
                "type": "number",
                "description": "窗口后分数走势：0 平稳；0–0.5 减速增长；0.5 匀速；0.5–1 加速增长；1 在窗口末端进入 forced 边界，不代表已发送。",
                "minimum": 0,
                "maximum": 1
              },
              "attentionWindowDays": {
                "type": "number"
              },
              "urgencyMultiplier": {
                "type": "number",
                "description": "正数，乘在本模型最终时间需求分上；1 不变、2 翻倍、0.5 减半。不改变候选窗口、周期或实际发送次数。",
                "exclusiveMinimum": 0
              }
            },
            "required": [
              "type",
              "urgencyMultiplier"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "reminderId"
      ]
    }
  }
};
