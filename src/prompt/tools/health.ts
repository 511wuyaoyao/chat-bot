/**
 * health 领域发送给模型的工具定义与使用指南。
 */

import type { ToolDefinition } from "../../agent/tool-registry";

export const GET_ACTIVITY_TIMELINE_DEFINITION: ToolDefinition = {
  "type": "function",
  "function": {
    "name": "get_activity_timeline",
    "description": "只读查询日程实例列表和设备观测列表（睡眠、运动、半小时步数、有效站立），默认今天，最长七天。请结合两份列表推断用户每个时段可能在做什么、身体活动强度和行程负担，辅助安排行程与休息。区分计划、观测和推断。低步数或缺少观测不能直接认定用户久坐、休息或完成日程。身体活动强度不等于精神精力。维护已发生的活动请使用 Record 工具，无法通过本工具修改设备观测。",
    "parameters": {
      "type": "object",
      "properties": {
        "date": {
          "type": "string",
          "description": "可选自然日 YYYY-MM-DD；不传日期和时段时为今天。date 不能与 from/to 同用。"
        },
        "from": {
          "type": "string",
          "description": "自定义时段起点，格式 YYYY-MM-DD HH:mm；必须与 to 同时提供，按 Asia/Shanghai 时间。"
        },
        "to": {
          "type": "string",
          "description": "自定义时段终点，格式 YYYY-MM-DD HH:mm；不含终点，最长七天。"
        }
      }
    }
  }
};
