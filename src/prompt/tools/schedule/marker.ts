/**
 * schedule/marker 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../../agent/tool-registry";

export const CREATE_MARKER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "create_marker",
    "description": "只创建普通日期标记，用于记录发售、上映、比赛、生日、纪念日等客观事实。交易标记由账本同步创建。timeRules 描述事实发生的时间点，一次性事实使用一个不含 rrule 且 startAt=endAt 的生成项，每年重复使用 RFC 5545 rrule。Marker 不需要完成，也没有状态。",
    "parameters": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "description": "标记标题，去除首尾空白后不能为空。"
        },
        "description": {
          "type": "string",
          "description": "Agent 整理后的补充说明，可选。"
        },
        "sourceText": {
          "type": "string",
          "description": "创建标记时用户的原始发言，可选；保持原文，不要改写或总结。"
        },
        "location": {
          "type": "string",
          "description": "可选的实体地点、场馆名称或线上位置。"
        },
        "urgency": {
          "type": "string",
          "enum": [
            "宽松",
            "正常",
            "优先",
            "紧急"
          ],
          "description": "标记对用户的重要程度，可选，缺省为正常。"
        },
        "proactiveChat": {
          "type": "boolean",
          "description": "是否开启主动对话，可选，缺省关闭。开启后，标记日期到点时助理会主动开口和用户说一句自然的话（例如生日祝福、发售提醒）；说的话围绕该事实展开，方向与内容由 description 引导。"
        },
        "timeRules": {
          "type": "array",
          "minItems": 1,
          "description": "事实发生时间点的生成项列表，各项取并集；不含 rrule 的项只在 startAt 生成一个时间点。",
          "items": {
            "type": "object",
            "properties": {
              "startAt": {
                "type": "string",
                "description": "规则起点和事实发生时间，格式 YYYY-MM-DD HH:mm 或 YYYY-MM-DD。"
              },
              "endAt": {
                "type": "string",
                "description": "规则计算终点，格式必须与 startAt 相同且不得早于 startAt；一次性事实与 startAt 相同。"
              },
              "rrule": {
                "type": "string",
                "description": "可选 RFC 5545 RRULE 属性串，例如 FREQ=YEARLY；不带 RRULE:。"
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
export const CREATE_MARKER_GUIDE = "create_marker 日期标记规则说明\n- Marker 记录\"某个日期发生了什么\"这一客观事实，例如图书发售、影视上映、比赛、生日和纪念日；它不需要用户完成，也没有完成状态。\n- timeRules 是事实发生时间点的生成项列表，各项结果取并集；Marker 的规则只有时间点，不包含持续时间。\n- 一次性事实使用一个不含 rrule 的生成项，并令 startAt=endAt；多个具体日期使用多条不含 rrule 的单次生成项，不要提前展开周期实例。\n- 每年重复的事实（生日、纪念日等）使用 RFC 5545 rrule，例如 FREQ=YEARLY；rrule 只写重复部分，不包含 RRULE:、DTSTART 或 DTEND。\n- excludeDates 使用 YYYY-MM-DD，排除对应自然日的事实。\n- 用户需要\"做某件事\"时使用 create_task，需要\"某段时间的安排\"时使用 create_event，两者都不要用 create_marker。\n- proactiveChat 打开后，标记日期到点时助理会主动开口说一句自然的话（生日祝福、发售提醒等），说的话以 description 为方向与内容指引；它不产生提醒或交付，只在到点时触发一次。缺省关闭；关闭时不写入该字段。";

export const GET_MARKERS_DEFINITION: ToolDefinition = {
  type: "function",
  function: {
    name: "get_markers",
    description: "统一查询普通日期标记和只读交易标记。查账请指定 type=transaction，核对单笔交易时查明细，分析收支时查汇总。sync=fresh 表示同步成功，local 为本地快照，disabled 表示未开启同步。后两种情况下不能断言结果包含最新收支。交易明细返回 occurredAt、amount、currency、direction、category、remark、location 和 excluded。记账地点未必是消费地点。各筛选条件取交集。普通标记每条返回一次，按范围内首次命中实例排序。",
    parameters: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["all", "normal", "transaction"], description: "普通标记 normal、交易 transaction 或两者 all。汇总、交易专属筛选或按金额排序时只查交易。" },
        status: { type: "string", enum: ["upcoming", "past", "all"], description: "不传参数时默认 upcoming。查交易、明确 type=all 或指定日期、关键词、地点时默认 all。全天标记当天仍算 upcoming。" },
        fromDate: { type: "string", description: "起始日期 YYYY-MM-DD，含当天。与 toDate 成对提供。" },
        toDate: { type: "string", description: "结束日期 YYYY-MM-DD，含当天。与 fromDate 成对提供。" },
        keyword: { type: "string", description: "在标题、说明、分类、备注或记账地点中查找包含该文本的标记，任一字段命中即可。" },
        location: { type: "string", description: "地点包含的文本。与 remark 同时指定时两项都须匹配。" },
        category: { type: "string", description: "交易分类名称精确匹配，可用父分类、子分类或父分类/子分类全名。" },
        remark: { type: "string", description: "交易备注包含的文本。" },
        direction: { type: "string", enum: ["income", "expense"], description: "收入或支出。省略时也包含未分类方向 unknown。负数按原方向冲减。" },
        minAmount: { type: "number", minimum: 0, description: "交易金额绝对值下限，单位元，含边界。" },
        maxAmount: { type: "number", minimum: 0, description: "交易金额绝对值上限，单位元，含边界。" },
        mode: { type: "string", enum: ["detail", "summary"], description: "默认 detail 返回 markers。summary 按全部匹配交易在程序内汇总，返回 totals 和 groups。excluded=true 的交易只在明细展示，不计入收支和笔数。" },
        groupBy: { type: "string", enum: ["category", "day", "month", "location"], description: "仅 summary 可用，默认按分类，也可按日、月或记账地点分组。" },
        sortBy: { type: "string", enum: ["time", "amount"], description: "明细默认按时间，交易可按金额绝对值排序。" },
        order: { type: "string", enum: ["asc", "desc"], description: "明细默认降序，即将发生的标记默认按时间升序。" },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "每页最多返回的明细或分组数，默认 10，实际条数受输出长度限制。总额不受分页影响。" },
        cursor: { type: "string", description: "首页省略。继续时保持原筛选和排序，传回 nextCursor，直到其为 null。不要由单页推断全部结果。" },
      },
    },
  },
};

export const UPDATE_MARKER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "update_marker",
    "description": "按 markerId 局部修改普通日期标记，交易标记只读。未提供的字段保持不变。timeRules 提供后会整体替换，description/location 传 null 可清除。Marker 没有完成状态，不要写入 status。",
    "parameters": {
      "type": "object",
      "properties": {
        "markerId": {
          "type": "string",
          "description": "要修改的 Marker ID。"
        },
        "title": {
          "type": "string",
          "description": "新的标记标题，去除首尾空白后不能为空。"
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
          "description": "新的实体地点、场馆名称或线上位置；传 null 或空字符串可清除。"
        },
        "urgency": {
          "type": "string",
          "enum": [
            "宽松",
            "正常",
            "优先",
            "紧急"
          ],
          "description": "新的重要程度。"
        },
        "proactiveChat": {
          "type": [
            "boolean",
            "null"
          ],
          "description": "新的主动对话开关：true 开启，false 或 null 关闭（关闭后不保留该字段）。"
        },
        "timeRules": {
          "type": "array",
          "minItems": 1,
          "description": "替换后的完整日期规则列表，各项取并集；不含 rrule 的项只在 startAt 生成一个时间点。",
          "items": {
            "type": "object",
            "properties": {
              "startAt": {
                "type": "string",
                "description": "规则起点和事实发生时间，格式 YYYY-MM-DD HH:mm 或 YYYY-MM-DD。"
              },
              "endAt": {
                "type": "string",
                "description": "规则计算终点，格式必须与 startAt 相同且不得早于 startAt。"
              },
              "rrule": {
                "type": "string",
                "description": "可选 RFC 5545 RRULE 属性串，例如 FREQ=YEARLY；不带 RRULE:。"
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
        "markerId"
      ]
    }
  }
};
export const UPDATE_MARKER_GUIDE = "update_marker 日期标记修改说明\n- 必须使用 markerId 指定已有 Marker；markerId、createdAt 和 sourceText 都不可修改。\n- 只提供确实要改变的字段；未提供的字段保持原值。\n- description 和 location 传 null 或空字符串时会清除该字段。\n- timeRules 只要提供就会整体替换原规则列表，不会与旧规则逐项合并；修改单条规则时也必须提交修改后的完整列表。\n- Marker 永远没有 status 和 durationMinutes；\"这个日期是否已经过去\"由当前时间与 timeRules 即时计算，不要尝试写入完成状态。\n- 排除每年重复中的某一年时使用 excludeDates，不要为此删除整个 Marker。\n- proactiveChat 传 true 打开、传 false 或 null 关闭；关闭后该字段不保留。打开后标记日期到点助理会主动开口，description 是这次开口方向的主要依据。";

export const DELETE_MARKER_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "delete_marker",
    "description": "按 markerId 永久删除普通日期标记及其全部日期规则，交易标记只读。仅在记录有误或用户明确要求移除时使用。跳过某一年时应改用 excludeDates。",
    "parameters": {
      "type": "object",
      "properties": {
        "markerId": {
          "type": "string",
          "description": "要永久删除的 Marker ID。"
        }
      },
      "required": [
        "markerId"
      ]
    }
  }
};
export const DELETE_MARKER_GUIDE = "delete_marker 日期标记删除说明\n- 按 markerId 从 markers.json 中永久删除整个 Marker，包括它的全部日期规则。\n- 删除不可逆，且不会只删除某一次重复日期。\n- Marker 没有取消状态；只有确认这条日期事实记录有误或用户明确要求移除时才删除。\n- 只想跳过每年重复中的某一年时，不要删除整个 Marker；应使用 update_marker 把该日期加入对应规则的 excludeDates。";
