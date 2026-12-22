/**
 * Marker 基础数据结构。
 * 本文件只定义 Marker 的持久化契约，不包含规则展开、冲突检测或提醒生成逻辑。
 */

import type { TimeRule, Urgency } from "../types";

/**
 * 写入 markers.json 的完整 Marker 数据。
 *
 * Marker 只回答“某个日期发生了什么”这一客观事实，不回答“用户要做什么”。
 * 它因此比 Event 和 Task 各少一层语义：
 * - 不占用一段时间，所以没有 Event 的 durationMinutes，也不参与时间冲突检测。
 * - 不需要用户完成或确认，所以没有 Task 的 status，也不存在完成、取消和逾期。
 *
 * 某个 Marker 是否已经过去，由当前时间与 timeRules 即时计算，不写入存储。
 */
export interface Marker {
  /** 当前用户范围内稳定且唯一的 Marker ID；创建后不得修改。 */
  id: string;

  /** 用户可见标题；去除首尾空白后不得为空。 */
  title: string;

  /** 可选的补充说明；无内容时应省略，不保存空字符串。 */
  description?: string;

  /** 创建当前 Marker 时的用户原始发言；用于回溯创建依据，不保存 Agent 改写后的内容。 */
  sourceText?: string;

  /** 可选的实体地点、场馆名称或线上位置；无内容时应省略。 */
  location?: string;

  /**
   * 当前 Marker 的时间规则列表，是日期分布的唯一持久化事实源。
   * 数组至少包含一项；每条规则生成一个没有持续时间的时间点。
   * 一次性事实只写一项且不填 rrule；生日、纪念日等每年重复的事实使用 RFC 5545 RRULE。
   */
  timeRules: TimeRule[];

  /** Marker 对用户的重要程度；前端可据此统一映射标签颜色，Marker 本身不保存颜色。 */
  urgency: Urgency;

  /**
   * 是否开启主动对话；只在 true 时持久化，关闭时该字段不存在。
   * 开启后标记日期到点会触发一次助理主动开口（如生日祝福、发售提醒），方向与内容由 description 引导；
   * 它不产生提醒或交付，也不进入「待确认逾期项」。
   */
  proactiveChat?: boolean;

  /** 创建时间，由项目时间系统生成，创建后不得修改。 */
  createdAt: string;

  /** 最近一次持久化修改时间，由项目时间系统生成。 */
  updatedAt: string;
}
