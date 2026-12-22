/**
 * Task 基础数据结构。
 * Task 与 Event 使用同一套时间规则，但 Task 实例没有持续时间。
 */

import type { TimeRule, Urgency } from "../types";

/**
 * Task 的业务状态。
 * - pending：任务仍需处理。
 * - completed：任务已在业务上明确完成。
 * - cancelled：任务已取消，不再生成新的任务实例或提醒投递。
 */
export type TaskStatus = "pending" | "completed" | "cancelled";

/** 写入 tasks.json 的完整 Task 数据。 */
export interface Task {
  /** 当前用户范围内稳定且唯一的 Task ID；创建后不得修改。 */
  id: string;

  /** 用户可见标题；去除首尾空白后不得为空。 */
  title: string;

  /** 可选的补充说明；无内容时应省略，不保存空字符串。 */
  description?: string;

  /** 创建当前 Task 时的用户原始发言；用于回溯创建依据。 */
  sourceText?: string;

  /** 可选的实体地点、房间名称或线上位置；无内容时应省略。 */
  location?: string;

  /**
   * Task 的时间规则列表，是任务发生时间的唯一持久化事实源。
   * 每条规则生成没有持续时间的任务实例；重复方式使用标准 RFC 5545 RRULE。
   */
  timeRules: TimeRule[];

  /** Task 的紧急程度；前端可据此统一映射颜色，Task 本身不保存颜色。 */
  urgency: Urgency;

  /**
   * 是否开启主动对话；只在 true 时持久化，关闭时该字段不存在。
   * 开启后每个任务实例（DDL）到点会触发一次助理主动开口，开口的方向与内容由 description 引导。
   */
  proactiveChat?: boolean;

  /** Task 当前业务状态。 */
  status: TaskStatus;

  /** 创建时间，由项目时间系统生成，创建后不得修改。 */
  createdAt: string;

  /** 最近一次持久化修改时间，由项目时间系统生成。 */
  updatedAt: string;
}
