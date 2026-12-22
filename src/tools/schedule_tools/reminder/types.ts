/**
 * Reminder 的基础可序列化数据结构。
 * 具体提醒类型后续扩展，本文件只定义所有 Reminder 必须共享的最小父接口。
 */

import type { ScheduleOwnerType } from "../types";

/**
 * 所有具体 Reminder 的父接口。
 * 使用接口而不是 class，保证 Reminder 可以直接写入和读取 JSON。
 *
 * @example
 * interface AdvanceReminder extends ReminderBase<"advance"> {
 *   advanceMinutes: number;
 * }
 */
export interface ReminderBase<TReminderType extends string = string> {
  /** 当前用户范围内稳定且唯一的 Reminder ID；创建后不得修改。 */
  id: string;

  /** Reminder 所属宿主类型；Marker 不允许作为 Reminder 宿主。 */
  ownerType: ScheduleOwnerType;

  /** Reminder 所属 Event 或 Task 的稳定 ID。 */
  ownerId: string;

  /** 具体 Reminder 的判别字段，由子类型使用字符串字面量固定。 */
  reminderType: TReminderType;

  /** 创建时间，由项目时间系统生成，创建后不得修改。 */
  createdAt: string;

  /** 最近一次持久化修改时间，由项目时间系统生成。 */
  updatedAt: string;
}

/** 当前创建 Event 或 Task 时自动生成的最小 Reminder。 */
export interface DefaultReminder extends ReminderBase<"default"> {}

/** 可组合的语义模型配置；同一 Reminder 中每种模型最多出现一次。 */
export type ReminderModelConfig =
  | { type: "progress_checkin"; targetIntervalDays: number; flexDays: number; escalationFactor: number; urgencyMultiplier: number }
  | { type: "deadline_delivery"; attentionWindowDays: number; urgencyMultiplier: number };

/** Agent 创建和修改的通用 Reminder 持久化形式。 */
export interface ConfiguredReminder extends ReminderBase<"configured"> {
  focus: string;
  enabled: boolean;
  revision: number;
  models: ReminderModelConfig[];
  /** 最近一次进入 Top-N 结果的实例；只影响下轮排序，不表示消息已发送。 */
  rankingState?: { occurrenceId: string; shownAt: string; shownCount: number };
}

/** 旧默认关联与新通用 Reminder 共同保存在 reminders.json。 */
export type ReminderData = DefaultReminder | ConfiguredReminder;

/** schedule/reminder/reminders.json 的顶层持久化结构。 */
export interface ReminderStore {
  schemaVersion: number;
  reminders: ReminderData[];
}
