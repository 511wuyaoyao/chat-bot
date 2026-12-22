/**
 * 共享日程解析器的公开数据结构。
 * 本目录同时被前端日历与 schedule_tools/delivery 复用，类型自持，不反向依赖上层目录。
 */

/**
 * 与 debug-panel/contracts 的 ScheduleTimeRule 结构等价的本地定义。
 * 两端入参在结构上互相兼容，不需要任何映射代码。
 */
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

export type OccurrenceOwnerType = "task" | "event" | "marker";
export type TimeRuleSetKind = "single" | "multi-instance" | "recurring";

export interface ExpandOccurrenceRulesInput {
  ownerType: OccurrenceOwnerType;
  ownerId: string;
  timeRules: ScheduleTimeRule[];
  rangeStart: string;
  rangeEnd: string;
}

export interface ParsedOccurrence {
  occurrenceId: string;
  ownerType: OccurrenceOwnerType;
  ownerId: string;
  scheduledAt: string;
  endsAt: string;
  durationMinutes: number;
  sourceRuleIndexes: number[];
}

export interface OccurrenceConflict {
  code: "duration_mismatch";
  scheduledAt: string;
  sourceRuleIndexes: number[];
  durationMinutes: number[];
}

export interface OccurrenceParseError {
  code: "invalid_range" | "invalid_rule_time" | "invalid_rrule";
  ruleIndex?: number;
}

export interface OccurrenceParseResult {
  kind: TimeRuleSetKind;
  occurrences: ParsedOccurrence[];
  conflicts: OccurrenceConflict[];
  errors: OccurrenceParseError[];
}
