/**
 * Home 日历页面与本地后端共用的只读日程契约。
 */

export type ScheduleUrgency = "宽松" | "正常" | "优先" | "紧急";

/** 周历轨道半径（天）。前端 13 天轨道与后端交付范围计算共用同一个值。 */
export const SCHEDULE_TRACK_RADIUS_DAYS = 6;
export const SCHEDULE_TRACK_MIN_DAYS = 3;
export const SCHEDULE_TRACK_MAX_DAYS = 60;

export interface ScheduleTimeRule {
  startAt: string;
  endAt: string;
  durationMinutes?: number;
  rrule?: string;
  excludeDates?: string[];
  /** 推迟时只排除原实例，同一天的其他时刻仍有效。 */
  excludeTimes?: string[];
  /** 单次改期的原时间，避免与目标时刻的常规实例合并。 */
  movedFrom?: string;
}

export interface ScheduleEventItem {
  id: string;
  title: string;
  description?: string;
  sourceText?: string;
  location?: string;
  timeRules: ScheduleTimeRule[];
  urgency: ScheduleUrgency;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleTaskItem {
  id: string;
  title: string;
  description?: string;
  sourceText?: string;
  location?: string;
  timeRules: ScheduleTimeRule[];
  urgency: ScheduleUrgency;
  status: string;
  createdAt: string;
  updatedAt: string;
}

/** 日期标记：只回答“某个日期发生了什么”的事实，没有状态，也不参与交付。 */
export interface ScheduleMarkerItem {
  id: string;
  title: string;
  description?: string;
  sourceText?: string;
  location?: string;
  timeRules: ScheduleTimeRule[];
  urgency: ScheduleUrgency;
  createdAt: string;
  updatedAt: string;
}

/** 已发生的活动；没有紧急程度、提醒与日程完成状态。 */
export interface ScheduleRecordItem {
  id: string;
  activity: string;
  category: "sleep" | "exercise" | "other";
  description?: string;
  occurredOn: string;
  startAt?: string;
  endAt?: string;
  timeAccuracy: "date_only" | "approximate" | "exact";
  origin: "user_requested" | "user_stated" | "agent_inferred" | "device_observed";
  evidence: string;
  sourceRef?: string;
  verificationStatus: "unverified" | "confirmed" | "rejected";
  createdAt: string;
  updatedAt: string;
}

/** 终极提醒的展示契约；前端按 occurrenceId 匹配到具体日程实例。 */
export interface ScheduleDeliveryItem {
  id: string;
  ownerType: "event" | "task";
  ownerId: string;
  occurrenceId: string;
  scheduledAt: string;
  deliveryType: string;
  status: string;
  submittedAt?: string;
  completedAt?: string;
  incompleteAt?: string;
  actualAt?: string;
  timeAccuracy?: "inferred" | "exact";
  cancelledAt?: string;
}

/** 日程交付设置：前端「设置」页读写，保存在数据目录的 delivery-settings.json。 */
export interface ScheduleSettings {
  deliveryWindowDays: number;
  scanIntervalSeconds: number;
  calendarDebounceMinutes: number;
}

export interface ScheduleSnapshot {
  personIds: string[];
  personId: string | null;
  events: ScheduleEventItem[];
  tasks: ScheduleTaskItem[];
  markers: ScheduleMarkerItem[];
  records: ScheduleRecordItem[];
  deliveries: ScheduleDeliveryItem[];
  warnings: string[];
}
