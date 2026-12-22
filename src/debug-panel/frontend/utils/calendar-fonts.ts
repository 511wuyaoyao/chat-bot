/**
 * 日历字号 / 字重偏好的取值范围与收敛函数。
 * 首页渲染（注入 CSS 自定义属性）与设置页控件共用这一份，避免两边各写一套边界。
 */

export interface FontSettingRange {
  min: number;
  max: number;
  step: number;
  defaultValue: number;
}

/** 日历条目（事件色块、任务线与标记）的文字字号，单位 px。 */
export const OCCURRENCE_FONT_SIZE_RANGE: FontSettingRange = { min: 8, max: 20, step: 1, defaultValue: 10 };

/** 日历条目的文字字重。 */
export const OCCURRENCE_FONT_WEIGHT_RANGE: FontSettingRange = { min: 300, max: 900, step: 100, defaultValue: 700 };

/** 日期头（周几与日期）的字号，单位 px。 */
export const DAY_HEAD_FONT_SIZE_RANGE: FontSettingRange = { min: 10, max: 24, step: 1, defaultValue: 15 };

/** 日期头的文字字重。 */
export const DAY_HEAD_FONT_WEIGHT_RANGE: FontSettingRange = { min: 300, max: 900, step: 100, defaultValue: 700 };

/** 把本地存储里的值收敛到合法区间并吸附到步长；不是有限数字时回退默认值。 */
export function clampFontSetting(value: unknown, range: FontSettingRange): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return range.defaultValue;
  const clamped = Math.min(range.max, Math.max(range.min, parsed));
  return Math.round(clamped / range.step) * range.step;
}
