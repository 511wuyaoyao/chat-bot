/**
 * 截止交付语义模型的基础类与临近 DDL 的纯评分函数。
 * 仅计算尚未逾期的时间需求，不读取宿主状态、不领取或发送提醒。
 */

export interface DeadlineDeliveryConfig {
  attentionWindowDays: number;
  urgencyMultiplier: number;
}

export interface DeadlineDeliveryScore {
  eligible: boolean;
  /** DDL 边界已到达，调用方需按强制优先级处理，不序列化 Infinity。 */
  forced: boolean;
  /** 强制边界时为 null；其他情况为有限的非负分数。 */
  score: number | null;
  /** 0 为关注窗口起点，1 为 DDL。 */
  phase: number;
}

const DAY_MS = 86_400_000;
const CURVE_SCALE = 10;
const RISE_EXPONENT = 1.5;
const DIVERGENCE_EXPONENT = 1;

/** 单个 deadline_delivery 插件实例的配置与纯评分能力。 */
export class DeadlineDeliveryModel {
  readonly type = "deadline_delivery" as const;
  readonly config: Readonly<DeadlineDeliveryConfig>;

  constructor(config: DeadlineDeliveryConfig) {
    if (!Number.isFinite(config.attentionWindowDays) || config.attentionWindowDays <= 0 ||
        !Number.isFinite(config.urgencyMultiplier) || config.urgencyMultiplier <= 0) {
      throw new RangeError("无效的截止交付模型参数");
    }
    this.config = Object.freeze({ ...config });
  }

  /** deadlineAtMs 来自 Task 的具体 occurrence；全天 DDL 须由调用方先确定截止时刻。 */
  evaluate(nowMs: number, deadlineAtMs: number): DeadlineDeliveryScore {
    if (!Number.isFinite(nowMs) || !Number.isFinite(deadlineAtMs)) {
      throw new RangeError("截止交付评分需要有限的时间戳");
    }
    const windowMs = this.config.attentionWindowDays * DAY_MS;
    const phase = (nowMs - (deadlineAtMs - windowMs)) / windowMs;
    if (phase < 0 || nowMs > deadlineAtMs) {
      return { eligible: false, forced: false, score: 0, phase };
    }
    if (nowMs === deadlineAtMs) {
      return { eligible: true, forced: true, score: null, phase: 1 };
    }
    const score = this.config.urgencyMultiplier * CURVE_SCALE *
      Math.pow(phase, RISE_EXPONENT) / Math.pow(1 - phase, DIVERGENCE_EXPONENT);
    return { eligible: true, forced: false, score: Math.min(score, Number.MAX_SAFE_INTEGER), phase };
  }
}
