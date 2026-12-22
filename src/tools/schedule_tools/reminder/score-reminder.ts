/**
 * 使用 Reminder 已配置的两条语义曲线计算时间分，并将有效分数直接相加。
 */

import { Reminder } from "./reminder";
import type { ConfiguredReminder } from "./types";

const DAY_MS = 86_400_000;

export interface ReminderScoreContext {
  /** 最近一次确认有进展的时刻；没有进展时由调用方提供跟进起点。 */
  progressAnchorAtMs?: number;
  /** Task 具体实例的 DDL；使用 deadline_delivery 时必须提供。 */
  deadlineAtMs?: number;
}

export interface ReminderModelContribution {
  type: "progress_checkin" | "deadline_delivery";
  eligible: boolean;
  forced: boolean;
  score: number | null;
}

export interface ReminderTimeScore {
  eligible: boolean;
  forced: boolean;
  /** 任一模型强制触发时为 null，其余情况是两个有效模型分数之和。 */
  score: number | null;
  contributions: ReminderModelContribution[];
}

/** 不过滤宿主状态、不读取数据也不发送；调用方先使用 filterReminders。 */
export function scoreReminder(
  reminder: ConfiguredReminder,
  context: ReminderScoreContext,
  nowMs: number
): ReminderTimeScore {
  if (!Number.isFinite(nowMs)) throw new RangeError("提醒评分需要有效的当前时间");

  const contributions: ReminderModelContribution[] = new Reminder(reminder).models.map((model) => {
    if (model.type === "progress_checkin") {
      if (context.progressAnchorAtMs === undefined || !Number.isFinite(context.progressAnchorAtMs)) {
        throw new RangeError("进展跟进评分缺少有效的周期锚点");
      }
      const targetAtMs = context.progressAnchorAtMs + model.config.targetIntervalDays * DAY_MS;
      const result = model.evaluate(nowMs, targetAtMs);
      return { type: model.type, eligible: result.eligible, forced: result.forced, score: result.score };
    }
    if (context.deadlineAtMs === undefined || !Number.isFinite(context.deadlineAtMs)) {
      throw new RangeError("截止交付评分缺少有效的实例 DDL");
    }
    const result = model.evaluate(nowMs, context.deadlineAtMs);
    return { type: model.type, eligible: result.eligible, forced: result.forced, score: result.score };
  });
  const active = contributions.filter((item) => item.eligible);
  if (active.length === 0) return { eligible: false, forced: false, score: 0, contributions };
  if (active.some((item) => item.forced)) return { eligible: true, forced: true, score: null, contributions };
  const score = active.reduce((sum, item) => sum + (item.score ?? 0), 0);
  if (!Number.isFinite(score)) throw new RangeError("提醒时间分超出有限数值范围");
  return { eligible: true, forced: false, score, contributions };
}
