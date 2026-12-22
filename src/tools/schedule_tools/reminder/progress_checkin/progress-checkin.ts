/**
 * 进展跟进语义模型的基础类与连续评分曲线。
 * 只计算本模型的时间需求，不读取进展事实、不领取或发送提醒。
 */

export interface ProgressCheckinConfig {
  targetIntervalDays: number;
  flexDays: number;
  escalationFactor: number;
  urgencyMultiplier: number;
}

export interface ProgressCheckinScore {
  eligible: boolean;
  /** 数学发散边界已到达；调用方应按强制优先级处理，不序列化 Infinity。 */
  forced: boolean;
  /** 强制边界时为 null；其他情况为有限的非负分数。 */
  score: number | null;
  /** 0 为窗口起点，0.5 为标准提醒日，1 为模糊窗口末端。 */
  phase: number;
}

const DAY_MS = 86_400_000;
const CURVE = { start: 0, rise: 40, escalation: 15, bend: 1.6 } as const;

/** 单个 progress_checkin 插件实例的配置与纯评分能力。 */
export class ProgressCheckinModel {
  readonly type = "progress_checkin" as const;
  readonly config: Readonly<ProgressCheckinConfig>;

  constructor(config: ProgressCheckinConfig) {
    validateConfig(config);
    this.config = Object.freeze({ ...config });
  }

  /** targetAtMs 由外层 Reminder 根据周期锚点和 targetIntervalDays 计算。 */
  evaluate(nowMs: number, targetAtMs: number): ProgressCheckinScore {
    if (!Number.isFinite(nowMs) || !Number.isFinite(targetAtMs)) {
      throw new RangeError("进展跟进评分需要有限的时间戳");
    }
    const { flexDays, escalationFactor: r, urgencyMultiplier } = this.config;
    const x = (nowMs - (targetAtMs - flexDays * DAY_MS)) / (2 * flexDays * DAY_MS);
    if (x < 0) return { eligible: false, forced: false, score: 0, phase: x };
    if (r === 1 && x >= 1) return { eligible: true, forced: true, score: null, phase: x };

    const curve = CURVE;
    const edge = Math.min(x, 1);
    const bend = curve.bend * (2 * r - 1);
    const steps = Math.max(1, Math.ceil(edge * 512));
    const step = edge / steps;
    let score = curve.start;
    for (let index = 0; index < steps; index += 1) {
      const z = (index + 0.5) * step;
      const smooth = 3 * z * z - 2 * z * z * z;
      const baseSlope = curve.rise * 30 * z * z * (1 - z) * (1 - z);
      const escalationSlope = curve.escalation * r * Math.exp(bend * (z - 1)) / (1 - r * smooth);
      score += (baseSlope + escalationSlope) * step;
    }
    if (x > 1 && r > 0) {
      const after = x - 1;
      const edgeSlope = curve.escalation * r / (1 - r);
      score += Math.abs(bend) < 1e-12
        ? edgeSlope * after
        : edgeSlope * Math.expm1(bend * after) / bend;
    }
    return {
      eligible: true,
      forced: false,
      score: Math.min(score * urgencyMultiplier, Number.MAX_SAFE_INTEGER),
      phase: x,
    };
  }
}

function validateConfig(config: ProgressCheckinConfig): void {
  if (!Number.isFinite(config.targetIntervalDays) || config.targetIntervalDays <= 0 ||
      !Number.isFinite(config.flexDays) || config.flexDays <= 0 ||
      config.flexDays >= config.targetIntervalDays ||
      !Number.isFinite(config.escalationFactor) || config.escalationFactor < 0 || config.escalationFactor > 1 ||
      !Number.isFinite(config.urgencyMultiplier) || config.urgencyMultiplier <= 0) {
    throw new RangeError("无效的进展跟进模型参数");
  }
}
