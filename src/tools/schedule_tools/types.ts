/**
 * Event 与 Task 共用的日程基础类型。
 * 本文件只定义同级领域共同使用的时间规则和紧急程度，不包含具体业务状态。
 */

/**
 * 日程规则的计算范围与重复方式。
 * Event、Task 和 Marker 使用相同规则；Event 另行增加实例持续时间。
 */
export interface TimeRule {
  /** 规则计算起点，同时作为 RFC 5545 中的 DTSTART。 */
  startAt: string;

  /**
   * 规则计算终点，使用包含边界，必须不早于 startAt。
   * 只有开始时间落在 startAt 至 endAt 范围内的实例才有效。
   */
  endAt: string;

  /**
   * 可选的 RFC 5545 RRULE 属性串，只描述重复方式。
   * 缺省表示只在 startAt 生成一个实例。
   */
  rrule?: string;

  /** 排除当前规则在对应自然日生成的全部实例，日期格式为 YYYY-MM-DD。 */
  excludeDates?: string[];
  /** 推迟时只排除原实例，同一天的其他时刻仍有效。 */
  excludeTimes?: string[];
  /** 单次改期的原时间，避免与目标时刻的常规实例合并。 */
  movedFrom?: string;
}

/**
 * Event、Task 与 Marker 共用的紧急程度。
 * - 宽松：时间要求不紧，可以灵活调整。
 * - 正常：按照原定时间处理，无需额外关注，也是默认值。
 * - 优先：应优先于普通事项处理，但不要求立即行动。
 * - 紧急：需要立即或尽快处理，延误可能产生明显影响。
 */
export type Urgency = "宽松" | "正常" | "优先" | "紧急";

/** 可以拥有 Reminder 并生成 Delivery 的日程宿主；Marker 不属于可提醒宿主。 */
export type ScheduleOwnerType = "event" | "task";
