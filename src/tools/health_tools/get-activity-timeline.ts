/**
 * 注册日程与可穿戴设备观测的统一只读时间线工具。
 */

import { GET_ACTIVITY_TIMELINE_DEFINITION } from "../../prompt/tools/output";

import { toolRegistry } from "../../agent/output";
import type { ToolHandler } from "../../agent/output";
import { HEALTH_EVENT_MESSAGES } from "../../messages";
import { readHealthTimeline } from "./health-store";
import { watchStatus } from "./sync";
import { parseQueryRange, readScheduleTimeline } from "./timeline";

export const getActivityTimelineTool: ToolHandler = {
  definition: GET_ACTIVITY_TIMELINE_DEFINITION,
  async execute(args, userId) {
    const range = parseQueryRange(args);
    if (!range) return { success: false, error: HEALTH_EVENT_MESSAGES.invalidRange };
    try {
      const schedules = readScheduleTimeline(userId, range);
      const sync = watchStatus(userId);
      const health = readHealthTimeline(userId, range);
      return {
        success: true,
        range: { from: range.from, to: range.to, timeZone: "Asia/Shanghai" },
        schedules,
        observations: health.observations,
        health: { status: health.status,
          availableTypes: health.availableTypes, syncStatus: sync, syncScope: "watermark",
          ...(health.syncedAt ? { syncedAt: health.syncedAt } : {}),
          ...(sync === "failed" ? { note: HEALTH_EVENT_MESSAGES.healthSyncFailed }
            : sync === "unconfigured" ? { note: HEALTH_EVENT_MESSAGES.inactive }
            : health.note ? { note: health.note } : {}) },
      };
    } catch {
      return { success: false, error: HEALTH_EVENT_MESSAGES.queryFailed };
    }
  },
};

toolRegistry.register(getActivityTimelineTool);
