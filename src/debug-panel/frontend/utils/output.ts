/**
 * debug-panel/frontend/utils 目录允许向外暴露的公开边界。
 */

export { cloneConfigValue, configGroupId, parseUsers, sameAccount, sameValue, syncPrimaryAccount } from "./config";
export {
  DAY_HEAD_FONT_SIZE_RANGE,
  DAY_HEAD_FONT_WEIGHT_RANGE,
  OCCURRENCE_FONT_SIZE_RANGE,
  OCCURRENCE_FONT_WEIGHT_RANGE,
  clampFontSetting,
} from "./calendar-fonts";
export type { FontSettingRange } from "./calendar-fonts";
export {
  groupSessionsByPerson,
  hasThinking,
  sessionThinkingContent,
  sessionActiveMessageCount,
  sessionMessageCount,
  shouldShowMessageInSession,
  shouldShowThinkingInSession,
  visibleSessionMessages,
} from "./sessions";
export { formatBytes, formatTime, formatTraceTime, messageContent, shortSessionId } from "./view";
export {
  DEFAULT_OVERDUE_PALETTE,
  OVERDUE_TITLE_FONT_SIZE,
  OVERDUE_TITLE_LINE,
  OVERDUE_TITLE_LINE_HEIGHT,
  OVERDUE_TITLE_WEIGHT,
  OVERDUE_TITLE_WEIGHT_FULL,
  OVERDUE_VERTICAL_GAP,
  overdueCardVars,
  overdueStackVars,
  resolveOverduePalette,
} from "./overdue-visuals";
export type { OverdueHsl, OverduePalette, OverdueTier, ResolvedOverduePalette } from "./overdue-visuals";
