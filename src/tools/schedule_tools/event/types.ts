/**
 * Event 基础数据结构。
 * 本文件只定义 Event 的持久化契约和派生结果类型，不包含规则展开、冲突检测或提醒生成逻辑。
 */

import type { TimeRule, Urgency } from "../types";

/**
 * Event 的业务状态。
 * - confirmed：事件有效，可以参与日历展示、冲突检测和提醒生成。
 * - completed：事件已在业务上明确完成，仅作为历史保留，不再生成新的提醒投递。
 * - cancelled：事件已取消，仅作为历史保留，不再生成新的提醒投递。
 */
export type EventStatus = "confirmed" | "completed" | "cancelled";

/**
 * 一条可独立展开的简单时间规则。
 * 复杂日程必须由多条简单规则组合。重复规则只允许固定间隔的单一序列；
 * 不允许一个周期生成多个实例，也不允许通过排除日期跳过实例。
 */
export interface EventTimeRule extends TimeRule {
  /**
   * 每个有效实例占用的分钟数，必须是大于 0 的整数。
   * 实例结束时间由“实例开始时间 + durationMinutes”动态计算，与规则的 endAt 无关。
   */
  durationMinutes: number;
}

/**
 * Event 全部有效实例的动态计算时间范围。
 * @computed 由领域服务根据 timeRules、durationMinutes 和排除日期即时计算。
 * 该结构不是 Event 的持久化字段，禁止写入 events.json。
 */
export interface EventTimeBounds {
  /** 所有有效实例中最早的开始时间。 */
  startAt: string;

  /**
   * 所有有效实例中最晚的结束时间。
   * 任意规则无限重复时无法得到有限结束边界，此字段省略。
   */
  endAt?: string;
}

/** Event 写入 events.json 的完整基础数据。 */
export interface Event {
  /** 当前用户范围内稳定且唯一的 Event ID；创建后不得修改。 */
  id: string;

  /** 用户可见标题；去除首尾空白后不得为空。 */
  title: string;

  /** 可选的补充说明；无内容时应省略，不保存空字符串。 */
  description?: string;

  /** 创建当前 Event 时的用户原始发言；用于回溯创建依据，不保存 Agent 改写后的内容。 */
  sourceText?: string;

  /** 可选的实体地点、房间名称或线上会议位置；无内容时应省略。 */
  location?: string;

  /**
   * 当前 Event 的实例生成项列表，是日程时间分布的唯一持久化事实源。
   * 每项都是本项目的 TimeRule；不含 rrule 时生成单个实例，含 rrule 时按 RFC 5545 重复展开。
   * 数组至少包含一项；一次性日程恰好一项，复杂或不规则日程通过多项组合。
   * 前端色块、冲突检测和提醒投递都基于规则展开后的具体实例。
   */
  timeRules: EventTimeRule[];

  /** Event 的紧急程度；前端可据此统一映射颜色，Event 本身不保存颜色。 */
  urgency: Urgency;

  /**
   * 是否开启主动对话；只在 true 时持久化，关闭时该字段不存在。
   * 开启后每个实例到点会触发一次助理主动开口，开口的方向与内容由 description 引导。
   */
  proactiveChat?: boolean;

  /**
   * Event 当前业务状态。
   * completed 必须由业务操作明确写入，不得因为所有实例的结束时间已过去而自动设置。
   */
  status: EventStatus;

  /** 创建时间，由项目时间系统生成，创建后不得修改。 */
  createdAt: string;

  /** 最近一次持久化修改时间，由项目时间系统生成。 */
  updatedAt: string;
}
