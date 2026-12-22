/**
 * Home 日历页面的 schedule 数据浏览器。
 * Event、Task、Marker 只读 JSON；Record 与终极提醒经领域边界读取，完成操作同样经由交付边界写入。
 */

import fs from "node:fs";
import path from "node:path";
import { CALENDAR_MESSAGES, DELIVERY_MESSAGES } from "../../messages";
import {
  DeliveryStoreError,
  changeDeliverySchedule,
  markDeliveryIncomplete,
  getDisplayDeliveries,
  readRecords,
  changeDeliveryCompletion,
} from "../../tools/schedule_tools/output";
import { logger, shiftDateKey, todayStr } from "../../utils/output";
import type {
  ScheduleDeliveryItem,
  ScheduleEventItem,
  ScheduleMarkerItem,
  ScheduleRecordItem,
  ScheduleSnapshot,
  ScheduleTaskItem,
} from "../contracts/output";
import { SCHEDULE_TRACK_MAX_DAYS, SCHEDULE_TRACK_MIN_DAYS, SCHEDULE_TRACK_RADIUS_DAYS } from "../contracts/output";

const DATA_ROOT = path.resolve(process.cwd(), "data");
const PERSON_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface HomeDeliveryRange {
  start: string;
  end: string;
}

export interface CompleteDeliveryResult {
  success: boolean;
  delivery?: ScheduleDeliveryItem;
  error?: string;
}

function normalizeTrackDays(value: number): number {
  return Number.isInteger(value) && value >= SCHEDULE_TRACK_MIN_DAYS && value <= SCHEDULE_TRACK_MAX_DAYS
    ? value : SCHEDULE_TRACK_RADIUS_DAYS;
}

/** 日历详情和逾期列表共用改期、结束周期入口。 */
export function changeHomeDelivery(personId: string, deliveryId: string, action: "postpone" | "finishSeries" | "mark_incomplete", target?: string) {
  try {
    if (action === "mark_incomplete") {
      markDeliveryIncomplete(personId, deliveryId, "frontend");
      return { success: true };
    }
    const result = changeDeliverySchedule(personId, deliveryId, action, target);
    if (result === "ok") return { success: true };
    return { success: false, error: result === "invalidTime" ? CALENDAR_MESSAGES.invalidPostponeTime : CALENDAR_MESSAGES.staleDelivery };
  } catch (error) {
    logger.error("日历交付操作失败", { personId, deliveryId, action, error: String(error) });
    return { success: false, error: CALENDAR_MESSAGES.deliveryChangeFailed };
  }
}

export function getScheduleSnapshot(
  requestedPersonId?: string,
  range?: { start?: string; end?: string; pastDays?: number; futureDays?: number }
): ScheduleSnapshot {
  const personIds = listSchedulePersonIds();
  const personId = selectPersonId(personIds, requestedPersonId);
  if (!personId) {
    return { personIds, personId: null, events: [], tasks: [], markers: [], records: [], deliveries: [], warnings: [] };
  }

  const warnings: string[] = [];
  const scheduleRoot = path.join(DATA_ROOT, personId, "schedule");
  const events = readArray<ScheduleEventItem>(
    path.join(scheduleRoot, "event", "events.json"),
    "events.json",
    personId,
    warnings
  );
  const tasks = readArray<ScheduleTaskItem>(
    path.join(scheduleRoot, "task", "tasks.json"),
    "tasks.json",
    personId,
    warnings
  );
  const markers = readArray<ScheduleMarkerItem>(
    path.join(scheduleRoot, "marker", "markers.json"),
    "markers.json",
    personId,
    warnings
  );
  let records: ScheduleRecordItem[] = [];
  try {
    records = readRecords(personId);
  } catch (error) {
    warnings.push(CALENDAR_MESSAGES.invalidDataFile("records.json"));
    logger.warn("读取 Home 时段记录失败", { personId, error: String(error) });
  }
  const deliveries = readDeliveries(personId, events, tasks, range, warnings);

  return { personIds, personId, events, tasks, markers, records, deliveries, warnings };
}

/** Home 页需要的交付范围：可调轨道与各宿主最早规则起点取并集。 */
export function computeHomeDeliveryRange(
  earliestStartAt: string | null,
  todayDateKey: string,
  pastDays = SCHEDULE_TRACK_RADIUS_DAYS,
  futureDays = SCHEDULE_TRACK_RADIUS_DAYS
): HomeDeliveryRange {
  const trackStart = shiftDateKey(todayDateKey, -normalizeTrackDays(pastDays));
  const trackEnd = shiftDateKey(todayDateKey, normalizeTrackDays(futureDays));
  const earliest = earliestStartAt ? earliestStartAt.slice(0, 10) : null;
  return { start: earliest && earliest < trackStart ? earliest : trackStart, end: trackEnd };
}

/** 前端「已完成」按钮入口：把「已提交」的终极提醒迁移为「已完成」。 */
export function completeHomeDelivery(personId: string, deliveryId: string): CompleteDeliveryResult {
  try {
    const delivery = changeDeliveryCompletion(personId, deliveryId, true, "frontend", true);
    return { success: true, delivery: toScheduleDeliveryItem(delivery) };
  } catch (error) {
    if (!(error instanceof DeliveryStoreError)) throw error;
    return { success: false, error: deliveryErrorMessage(error) };
  }
}

/** 弹窗切换一个实例的终极提醒完成状态，并同步非周期 Event/Task 宿主。 */
export function setHomeDeliveryCompletion(personId: string, deliveryId: string, completed: boolean): CompleteDeliveryResult {
  try {
    const delivery = changeDeliveryCompletion(personId, deliveryId, completed, "frontend");
    return { success: true, delivery: toScheduleDeliveryItem(delivery) };
  } catch (error) {
    if (!(error instanceof DeliveryStoreError)) throw error;
    return { success: false, error: deliveryErrorMessage(error) };
  }
}

function readDeliveries(
  personId: string,
  events: ScheduleEventItem[],
  tasks: ScheduleTaskItem[],
  range: { start?: string; end?: string; pastDays?: number; futureDays?: number } | undefined,
  warnings: string[]
): ScheduleDeliveryItem[] {
  const earliest = [...events, ...tasks]
    .flatMap((host) => host.timeRules.map((rule) => rule.startAt))
    .sort((left, right) => left.localeCompare(right))[0] ?? null;
  const computed = computeHomeDeliveryRange(earliest, todayStr(), range?.pastDays, range?.futureDays);
  const start = range?.start && DATE_KEY_PATTERN.test(range.start) ? range.start : computed.start;
  const end = range?.end && DATE_KEY_PATTERN.test(range.end) ? range.end : computed.end;

  try {
    return getDisplayDeliveries(personId, start, end).map(toScheduleDeliveryItem);
  } catch (error) {
    if (!(error instanceof DeliveryStoreError)) throw error;
    warnings.push(DELIVERY_MESSAGES.readFailed);
    logger.warn("读取终极提醒失败", { personId, error: String(error) });
    return [];
  }
}

function toScheduleDeliveryItem(delivery: {
  id: string;
  ownerType: "event" | "task";
  ownerId: string;
  occurrenceId: string;
  scheduledAt: string;
  deliveryType: string;
  status: string;
  submittedAt?: string;
  completedAt?: string;
  incompleteAt?: string;
  actualAt?: string;
  timeAccuracy?: "inferred" | "exact";
  cancelledAt?: string;
}): ScheduleDeliveryItem {
  const item: ScheduleDeliveryItem = {
    id: delivery.id,
    ownerType: delivery.ownerType,
    ownerId: delivery.ownerId,
    occurrenceId: delivery.occurrenceId,
    scheduledAt: delivery.scheduledAt,
    deliveryType: delivery.deliveryType,
    status: delivery.status,
  };
  if (delivery.submittedAt !== undefined) item.submittedAt = delivery.submittedAt;
  if (delivery.completedAt !== undefined) item.completedAt = delivery.completedAt;
  if (delivery.incompleteAt !== undefined) item.incompleteAt = delivery.incompleteAt;
  if (delivery.actualAt) item.actualAt = delivery.actualAt;
  if (delivery.timeAccuracy) item.timeAccuracy = delivery.timeAccuracy;
  if (delivery.cancelledAt !== undefined) item.cancelledAt = delivery.cancelledAt;
  return item;
}

function deliveryErrorMessage(error: DeliveryStoreError): string {
  switch (error.code) {
    case "invalid_user_id":
      return DELIVERY_MESSAGES.invalidUser;
    case "invalid_delivery_id":
      return DELIVERY_MESSAGES.invalidDeliveryId;
    case "delivery_not_found":
      return DELIVERY_MESSAGES.notFound;
    case "delivery_already_finished":
      return DELIVERY_MESSAGES.alreadyFinished;
    case "invalid_transition":
    case "invalid_status":
      return DELIVERY_MESSAGES.invalidTransition;
    case "invalid_range":
      return DELIVERY_MESSAGES.invalidRange;
    case "read_failed":
      return DELIVERY_MESSAGES.readFailed;
    default:
      return DELIVERY_MESSAGES.writeFailed;
  }
}

function listSchedulePersonIds(): string[] {
  if (!fs.existsSync(DATA_ROOT)) return [];
  return fs.readdirSync(DATA_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && PERSON_ID_PATTERN.test(entry.name))
    .filter((entry) => fs.existsSync(path.join(DATA_ROOT, entry.name, "schedule")))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
}

function selectPersonId(personIds: string[], requestedPersonId?: string): string | null {
  if (!requestedPersonId) return personIds[0] ?? null;
  if (!PERSON_ID_PATTERN.test(requestedPersonId) || !personIds.includes(requestedPersonId)) return null;
  return requestedPersonId;
}

function readArray<T>(
  filePath: string,
  filename: string,
  personId: string,
  warnings: string[]
): T[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "")) as unknown;
    if (!Array.isArray(parsed)) throw new Error("expected array");
    return parsed as T[];
  } catch (error) {
    warnings.push(CALENDAR_MESSAGES.invalidDataFile(filename));
    logger.warn("读取 Home 日历数据失败", { personId, filePath, error: String(error) });
    return [];
  }
}
