/**
 * delivery 目录允许向外暴露的公开边界。
 */

export { onCalendarChange } from "./calendar-notifications";
export type {
  PendingChat,
  CalendarChange,
} from "./delivery-store";
export type {
  ReminderDelivery,
  ReminderDeliveryStatus,
  ReminderDeliveryStore,
  ReminderDeliveryType,
} from "./types";

export {
  DeliveryStoreError,
  buildDeliveryId,
  cancelDeliveries,
  claimDueProactiveDeliveries,
  completeUltimateDeliveriesForOwner,
  clearDeliveryStoreForTest,
  createDeliveries,
  findUltimateDelivery,
  correctActualTime,
  appendCalendarChange,
  readPendingChats,
  savePendingChats,
  pendingCalendarChanges,
  replaceUltimateDelivery,
  getDeliveries,
  getUltimateDeliveries,
  getDisplayDeliveries,
  listPendingDeliveries,
  reconcileOverdueDeliveries,
  setDeliveryStorageRootForTest,
  setUltimateDeliveryCompletion,
  markUltimateDeliveryIncomplete,
  updateDeliveryStatus,
} from "./delivery-store";
export type {
  DeliveryCreateInput,
  DeliveryListFilter,
  DeliveryStoreErrorCode,
} from "./delivery-store";

export {
  cancelAllPendingDeliveriesForOwner,
  cancelPendingDeliveriesBestEffort,
  completeUltimateDeliveriesBestEffort,
  ensureOwnerReminder,
  syncUltimateDeliveriesBestEffort,
  syncUltimateDeliveriesForOwner,
} from "./sync-ultimate-deliveries";
export type {
  DeliverySyncOptions,
  DeliverySyncOwner,
  DeliverySyncResult,
} from "./sync-ultimate-deliveries";

export {
  DEFAULT_DELIVERY_SETTINGS,
  DELIVERY_WINDOW_MAX_DAYS,
  DELIVERY_WINDOW_MIN_DAYS,
  DeliverySettingsError,
  SCAN_INTERVAL_MAX_SECONDS,
  SCAN_INTERVAL_MIN_SECONDS,
  clearDeliverySettingsForTest,
  readDeliverySettings,
  setDeliverySettingsRootForTest,
  updateDeliverySettings,
} from "./delivery-settings";
export type { DeliverySettings, DeliverySettingsErrorCode } from "./delivery-settings";
