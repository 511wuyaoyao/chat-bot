/**
 * 定时器类型定义
 * 描述提醒任务的状态、跟进策略和查询条件。
 */

export type ScheduleStatus = "pending" | "fired" | "snoozed" | "done" | "cancelled" | "expired";

export type ScheduleEventType =
  | "created"
  | "fired"
  | "followed_up"
  | "acknowledged"
  | "snoozed"
  | "rescheduled"
  | "completed"
  | "cancelled"
  | "expired"
  | "auto_repaired";

export interface ScheduleAckPolicy {
  enabled: boolean;
  retryAfterMinutes: number;
  maxRetriesPerDay: number;
  maxTotalRetries?: number;
  afterLimit: "daily_summary" | "pause" | "expire";
}

export interface ScheduleFollowUp {
  firedAt?: string;
  lastPromptAt?: string;
  retryCountToday: number;
  totalRetryCount: number;
  awaitingReply: boolean;
}

export interface ScheduleEvent {
  type: ScheduleEventType;
  at: string;
  note?: string;
}

export interface ScheduleQuery {
  status?: ScheduleStatus;
  scope?: "today" | "tomorrow" | "overdue" | "awaiting_reply" | "active" | "all";
  keyword?: string;
}

/** 定时任务条目 */
export interface ScheduleEntry {
  id: string;                  // 唯一 ID
  type: "recurring" | "once"; // recurring=定时任务(可重复) once=一次任务
  entryTitle: string;          // 关联的条目标题
  triggerAt: string;           // 触发时间 YYYY-MM-DD HH:mm
  message?: string;            // 自定义提醒文案，不填则自动生成
  repeatRule?: string;         // daily:HH:mm | weekly:D:HH:mm（D: 0=周日 1=周一…）
  enabled: boolean;            // 是否启用，false=暂停
  status?: ScheduleStatus;     // 当前状态
  ackPolicy?: ScheduleAckPolicy; // 未回应时的跟进策略
  followUp?: ScheduleFollowUp; // 当前轮跟进状态
  completedAt?: string;        // 完成时间
  cancelledAt?: string;        // 取消时间
  expiredAt?: string;          // 过期时间
  history?: ScheduleEvent[];   // 状态变更历史
  mutedUntil?: string;         // 静音截止时间 YYYY-MM-DD HH:mm，到期自动恢复
  lastFiredAt?: string;        // 上次触发时间，undefined=从未触发
  createdAt: string;           // 创建时间 YYYY-MM-DD HH:mm
  [key: string]: unknown;      // 自定义扩展字段
}

export type ScheduleAcknowledgeAction =
  | "fired"
  | "followed_up"
  | "done"
  | "snoozed"
  | "cancelled"
  | "expired";

/** 消息发送回调 */
export type SendFn = (userId: string, message: string) => Promise<void>;
