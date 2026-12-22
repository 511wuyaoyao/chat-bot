/**
 * 日历下层统计界面的前后端共享数据契约。
 */

export interface StatisticsActivitySummary {
  durationMinutes: number;
  recordCount: number;
}

export interface StatisticsFinanceSummary {
  status: "ready" | "empty" | "unavailable";
  income: number | null;
  expense: number | null;
  billCount: number;
  currency: "CNY";
}

export interface StatisticsSnapshot {
  personId: string;
  from: string;
  toExclusive: string;
  activitiesAvailable: boolean;
  sleep: StatisticsActivitySummary;
  exercise: StatisticsActivitySummary;
  finance: StatisticsFinanceSummary;
  /** 按日期升序排列的最近七个上海自然日；null 表示数据不可用或睡眠当天无记录。 */
  daily: Array<{ date: string; exerciseMinutes: number | null; expense: number | null; sleepMinutes: number | null }>;
  week: {
    from: string;
    toExclusive: string;
    elapsedDays: number;
    sleep: StatisticsActivitySummary;
    sleepRecordedDays: number;
    exercise: StatisticsActivitySummary;
    finance: StatisticsFinanceSummary;
  };
}
