/**
 * Reminder Delivery 的基础持久化数据结构。
 * Delivery 表示一个可提交、可结束的提醒工作项，不记录消息传输过程。
 */

import type { ScheduleOwnerType } from "../types";

/**
 * Delivery 在所属 Reminder 中的用途。
 * - 终极提醒：Task DDL 或 Event occurrence 到达时必须提交的最后一条提醒。
 * - 普通提醒：具体 Reminder 在终极提醒之前或之后释放的其他提醒。
 */
export type ReminderDeliveryType = "终极提醒" | "普通提醒";

/**
 * Delivery 的业务状态。
 * - 未提交：已生成并排期，实例尚未结束；计划时刻的主动对话另行领取。
 * - 已提交：实例结束后仍等待用户处理对应事项。
 * - 已完成：对应事项已经解决，本 Delivery 不再产生后续工作。
 * - 未完成：用户明确确认某次周期实例没做，归档且不结束系列。
 * - 已跳过：明确略过的周期实例，归档且不计入完成。
 * - 已取消：宿主取消、规则变化或用户取消导致本 Delivery 失效。
 */
export type ReminderDeliveryStatus = "未提交" | "已提交" | "已完成" | "未完成" | "已取消" | "已跳过";

/** 所有 Delivery 共用的稳定字段。 */
export interface ReminderDelivery {
  /** 当前用户范围内稳定且唯一的 Delivery ID；创建后不得修改。 */
  id: string;

  /** 释放本 Delivery 的 Reminder ID。 */
  reminderId: string;

  /** Delivery 所属宿主类型。 */
  ownerType: ScheduleOwnerType;

  /** Delivery 所属 Event 或 Task 的稳定 ID。 */
  ownerId: string;

  /**
   * 本 Delivery 对应的具体宿主实例 ID。
   * 一次性与周期性宿主都必须提供，避免状态落到整个周期系列上。
   */
  occurrenceId: string;

  /** 计划提交时间，使用项目统一的本地日期时间格式。 */
  scheduledAt: string;

  /** 本 Delivery 是终极提醒还是普通提醒。 */
  deliveryType: ReminderDeliveryType;

  /** 当前业务状态；状态迁移必须由 Delivery 领域服务统一完成。 */
  status: ReminderDeliveryStatus;

  /** 实例结束后进入待确认逾期状态的时间。 */
  submittedAt?: string;

  /** 到计划时刻的主动对话已被扫描器领取；领取先落盘，避免重启后重复开口。 */
  proactiveClaimedAt?: string;

  /** 对应事项完成、Delivery 进入“已完成”状态的时间。 */
  completedAt?: string;
  /** 用户明确确认本次周期实例没有完成的时间。 */
  incompleteAt?: string;
  /** 本次日程或任务的实际定位时间，不改变计划键、周期或 DDL。 */
  actualAt?: string;
  timeAccuracy?: "inferred" | "exact";

  /** Delivery 进入“已取消”状态的时间。 */
  cancelledAt?: string;

  /** 创建时间，由项目时间系统生成，创建后不得修改。 */
  createdAt: string;

  /** 最近一次状态或字段修改时间，由项目时间系统生成。 */
  updatedAt: string;
}

/** pending.json 与按月历史 JSON 共用的顶层持久化结构。 */
export interface ReminderDeliveryStore {
  /** 文件结构版本，必须是大于或等于 1 的整数，仅用于数据迁移。 */
  schemaVersion: number;

  /** Delivery 集合；同一文件内 id 必须唯一。 */
  deliveries: ReminderDelivery[];
}
