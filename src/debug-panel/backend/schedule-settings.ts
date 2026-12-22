/**
 * 日程交付设置的后端读写与校验。
 * 设置在交付领域存储里，Debug Config 不参与；本模块只做 HTTP 层的读写包装。
 */

import { DELIVERY_MESSAGES } from "../../messages";
import {
  DELIVERY_WINDOW_MAX_DAYS,
  DELIVERY_WINDOW_MIN_DAYS,
  DeliverySettingsError,
  SCAN_INTERVAL_MAX_SECONDS,
  SCAN_INTERVAL_MIN_SECONDS,
  readDeliverySettings,
  updateDeliverySettings,
} from "../../tools/schedule_tools/output";
import type { ScheduleSettings } from "../contracts/output";

export interface ScheduleSettingsPatchResult {
  success: boolean;
  settings?: ScheduleSettings;
  errors?: Record<string, string>;
}

export function getScheduleSettings(): ScheduleSettings {
  return readDeliverySettings();
}

/** 局部更新设置；字段非法时返回逐字段中文错误，不写入任何内容。 */
export function patchScheduleSettings(values: Record<string, unknown>): ScheduleSettingsPatchResult {
  try {
    return { success: true, settings: updateDeliverySettings(values) };
  } catch (error) {
    if (!(error instanceof DeliverySettingsError)) throw error;
    switch (error.code) {
      case "invalid_debounce":
        return { success: false, errors: { calendarDebounceMinutes: DELIVERY_MESSAGES.invalidDebounce } };
      case "invalid_window":
        return {
          success: false,
          errors: { deliveryWindowDays: DELIVERY_MESSAGES.invalidWindow(DELIVERY_WINDOW_MIN_DAYS, DELIVERY_WINDOW_MAX_DAYS) },
        };
      case "invalid_scan_interval":
        return {
          success: false,
          errors: { scanIntervalSeconds: DELIVERY_MESSAGES.invalidScanInterval(SCAN_INTERVAL_MIN_SECONDS, SCAN_INTERVAL_MAX_SECONDS) },
        };
      default:
        return { success: false, errors: { _global: DELIVERY_MESSAGES.writeFailed } };
    }
  }
}
