/**
 * debug-panel/contracts 目录允许向外暴露的公开边界。
 */

export { DEBUG_PANEL_ASSET_URLS, DEBUG_PANEL_ROUTE } from "./routes";
export type { FrontendPreferenceSnapshot } from "./preferences";
export { SCHEDULE_TRACK_RADIUS_DAYS, SCHEDULE_TRACK_MIN_DAYS, SCHEDULE_TRACK_MAX_DAYS } from "./schedule";
export type { StatisticsActivitySummary, StatisticsFinanceSummary, StatisticsSnapshot } from "./statistics";
export type {
  ScheduleDeliveryItem,
  ScheduleEventItem,
  ScheduleMarkerItem,
  ScheduleRecordItem,
  ScheduleSettings,
  ScheduleSnapshot,
  ScheduleTaskItem,
  ScheduleTimeRule,
  ScheduleUrgency,
} from "./schedule";
export type {
  ConfigDraftValue,
  ConfigFieldGroup,
  ConfigFieldSection,
  ConfigFieldType,
  DebugConfigField,
  DebugConfigGroup,
  DebugConfigOption,
  DebugConfigPatchError,
  DebugConfigPatchResult,
  DebugConfigState,
} from "./config";
