/**
 * Marker 主动对话触发。
 * 到点时为开启 proactiveChat 的 marker 产出「待发言事项」：先把窗口内全部未触发候选写入台账，
 * 再只为最新一条产出，防止同窗多条规则在下一轮把较早的那条补发。
 * marker 仍不生成 Reminder/Delivery，也不进入「待确认逾期项」。
 */

import { logger } from "../../../utils/logger";
import { nowLocal, shiftProjectMinutes } from "../../../utils/time-utils";
import { expandOccurrenceRules } from "../../../utils/schedule-parser/output";
import type { Urgency } from "../types";
import { DEFAULT_PROACTIVE_MAX_LATE_MS, isProactiveFireFresh } from "../scan-deliveries";
import { listFiredMarkerOccurrences, recordMarkerFires } from "./marker-fire-store";
import { readMarkers } from "./marker-store";

/** 本轮应由 marker 触发的一次主动对话；只返回数据，发送由调度层完成。 */
export interface MarkerProactiveFire {
  ownerType: "marker";
  ownerId: string;
  occurrenceId: string;
  title: string;
  scheduledAt: string;
  urgency: Urgency;
  description?: string;
  sourceText?: string;
  accountingBill?: boolean;
  location?: string;
}

/**
 * 收集本轮应由 marker 触发的主动对话，每个 marker 至多一条。
 * 台账写失败时本轮不发言（宁缺勿重），下一轮重试；单个 marker 失败不影响其他 marker。
 */
export function collectMarkerProactiveFires(
  userId: string,
  now = nowLocal(),
  options: { maxLateMs?: number; onBoundary?: (at: string) => void;
    stage?: (fire: MarkerProactiveFire) => void; onActive?: (id: string) => void; onFailure?: () => void } = {}
): MarkerProactiveFire[] {
  const maxLateMs = options.maxLateMs ?? DEFAULT_PROACTIVE_MAX_LATE_MS;
  const fires: MarkerProactiveFire[] = [];

  let markers;
  let fired: Set<string>;
  try {
    markers = readMarkers(userId);
    fired = listFiredMarkerOccurrences(userId);
  } catch (error) {
    options.onFailure?.();
    logger.error("marker 主动对话扫描读取失败", { userId, error: String(error) });
    return [];
  }

  // 窗口起点取「今天 00:00」与「now - maxLateMs」中较早者：前者保证全天实例（解析为当天 00:00）能被展开到
  const windowStart = shiftProjectMinutes(now, -Math.ceil(maxLateMs / 60_000)) ?? now;
  const todayStart = `${now.slice(0, 10)} 00:00`;
  const rangeStart = windowStart < todayStart ? windowStart : todayStart;

  for (const marker of markers) {
    if (marker.proactiveChat !== true) continue;
    try {
      // 账单只按来源领取一次，修订时间不能生成第二次主动对话。
      const bill = marker.sourceText?.startsWith("yimu-bill:");
      const parsed = expandOccurrenceRules({
        ownerType: "marker",
        ownerId: marker.id,
        timeRules: marker.timeRules,
        rangeStart,
        rangeEnd: options.onBoundary ? `${now.slice(0, 10)} 23:59` : now,
      });
      if (bill) {
        for (const item of parsed.occurrences) item.occurrenceId = `marker:${marker.id}:bill`;
      }
      if (options.onBoundary) {
        for (const item of parsed.occurrences) {
          if (fired.has(item.occurrenceId)) options.onActive?.(item.occurrenceId);
          if (item.scheduledAt > now && !fired.has(item.occurrenceId)) options.onBoundary(item.scheduledAt);
        }
      }
      const candidates = parsed.occurrences.filter(
        (occurrence) => isProactiveFireFresh(occurrence.scheduledAt, now, maxLateMs) && !fired.has(occurrence.occurrenceId)
      );
      if (candidates.length === 0) continue;

      const latest = candidates[candidates.length - 1];
      const fire: MarkerProactiveFire = {
        ownerType: "marker",
        ownerId: marker.id,
        occurrenceId: latest.occurrenceId,
        title: marker.title,
        scheduledAt: latest.scheduledAt,
        urgency: marker.urgency,
      };
      if (marker.description !== undefined) fire.description = marker.description;
      if (bill) {
        fire.accountingBill = true;
        fire.location = marker.location;
      } else if (marker.sourceText !== undefined) fire.sourceText = marker.sourceText;
      options.stage?.(fire);
      recordMarkerFires(userId, candidates.map((occurrence) => occurrence.occurrenceId), now);
      options.onActive?.(fire.occurrenceId);
      fires.push(fire);
    } catch (error) {
      options.onFailure?.();
      logger.error("marker 主动对话触发失败", { userId, markerId: marker.id, error: String(error) });
    }
  }

  return fires;
}
