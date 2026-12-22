/**
 * 用户实际活动的持久化数据结构。
 */

export type RecordOrigin = "user_requested" | "user_stated" | "agent_inferred" | "device_observed";
export type RecordCategory = "sleep" | "exercise" | "other";
export type RecordVerificationStatus = "unverified" | "confirmed" | "rejected";
export type RecordTimeAccuracy = "approximate" | "exact";

export interface ActivityRecord {
  /** 当前用户范围内稳定的记录 ID。 */
  id: string;
  /** 具体行为名称，如睡觉、看电影、运动。 */
  activity: string;
  /** 稳定的行为类别；具体名称仍由 activity 表示。 */
  category: RecordCategory;
  /** 可选的行为细节。 */
  description?: string;
  /** 行为发生的自然日，必须与起始时刻的日期一致。 */
  occurredOn: string;
  /** 行为的起始时刻。 */
  startAt: string;
  /** 行为的结束时刻，必须晚于 startAt。 */
  endAt: string;
  /** 时段的准确程度。 */
  timeAccuracy: RecordTimeAccuracy;
  /** 记录来源；不代表事实已被确认。 */
  origin: RecordOrigin;
  /** 原始发言片段或设备观测摘要；用于回溯依据。 */
  evidence: string;
  /** 来源消息或设备观测的稳定引用，可选。 */
  sourceRef?: string;
  /** 用户或系统对该事实的确认状态。 */
  verificationStatus: RecordVerificationStatus;
  createdAt: string;
  updatedAt: string;
}
