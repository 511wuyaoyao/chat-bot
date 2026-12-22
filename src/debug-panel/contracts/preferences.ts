// 网页和桌面共用的界面偏好快照；null 表示尚未由普通网页迁移。
export interface FrontendPreferenceSnapshot {
  values: Record<string, unknown> | null;
}
