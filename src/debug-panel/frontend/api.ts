/**
 * Frontend React API 请求封装。
 */

import type {
  DebugConfigState,
  DebugSessionDetail,
  DebugSessionList,
  DebugStatus,
  DebugTrace,
  ScheduleDeliveryItem,
  ScheduleSettings,
  ScheduleSnapshot,
  StatisticsSnapshot,
} from "./types";
import { DEBUG_PANEL_ROUTE } from "../contracts/output";
import { CALENDAR_MESSAGES } from "../../messages";

async function getJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${url} failed: ${response.status}`);
  return response.json() as Promise<T>;
}

export const debugApi = {
  subscribeSchedule(personId: string, update: (areas: string[]) => void) {
    const stream = new EventSource(`${DEBUG_PANEL_ROUTE}/schedule/changes?personId=${encodeURIComponent(personId)}`);
    // 初次连接和断线重连都补读，覆盖获取首个快照与建立连接之间的空隙。
    stream.onopen = () => update(["schedule", "record", "accounting"]);
    stream.onmessage = event => update(JSON.parse(event.data));
    return () => stream.close();
  },
  schedule: (personId?: string, pastDays?: number, futureDays?: number) => getJson<ScheduleSnapshot>(
    `${DEBUG_PANEL_ROUTE}/schedule?${new URLSearchParams({
      ...(personId ? { personId } : {}),
      ...(pastDays !== undefined ? { pastDays: String(pastDays) } : {}),
      ...(futureDays !== undefined ? { futureDays: String(futureDays) } : {}),
    })}`,
    { cache: "no-store" }
  ),
  statistics: (personId: string) => getJson<StatisticsSnapshot>(
    `${DEBUG_PANEL_ROUTE}/statistics?personId=${encodeURIComponent(personId)}`,
    { cache: "no-store" }
  ),
  completeDelivery: async (personId: string, deliveryId: string) => {
    const response = await fetch(`${DEBUG_PANEL_ROUTE}/deliveries/complete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ personId, deliveryId }),
    });
    const body = (await response.json()) as {
      success?: boolean;
      delivery?: ScheduleDeliveryItem;
      error?: string;
    };
    if (!response.ok) throw new Error(body.error || "标记完成失败");
    return body;
  },
  changeDelivery: async (personId: string, deliveryId: string, action: "postpone" | "finishSeries" | "mark_incomplete", target?: string) => {
    const response = await fetch(`${DEBUG_PANEL_ROUTE}/deliveries/action`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ personId, deliveryId, action, target }),
    });
    const body = (await response.json()) as { success?: boolean; error?: string };
    if (!response.ok || !body.success) throw new Error(body.error || CALENDAR_MESSAGES.deliveryChangeFailed);
  },
  setDeliveryCompletion: async (personId: string, deliveryId: string, completed: boolean) => {
    const response = await fetch(`${DEBUG_PANEL_ROUTE}/deliveries/completion`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ personId, deliveryId, completed }),
    });
    const body = (await response.json()) as { success?: boolean; delivery?: ScheduleDeliveryItem; error?: string };
    if (!response.ok) throw new Error(body.error || CALENDAR_MESSAGES.toggleCompletionDefaultError);
    return body;
  },
  scheduleSettings: () => getJson<ScheduleSettings>(`${DEBUG_PANEL_ROUTE}/schedule/settings`),
  patchScheduleSettings: async (values: Record<string, string | number>) => {
    const response = await fetch(`${DEBUG_PANEL_ROUTE}/schedule/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ values }),
    });
    const body = (await response.json()) as {
      success?: boolean;
      settings?: ScheduleSettings;
      errors?: Record<string, string>;
    };
    if (!response.ok) {
      const firstError = Object.values(body.errors ?? {})[0];
      throw new Error(firstError || "保存失败");
    }
    return body;
  },
  traces: () => getJson<DebugTrace[]>(`${DEBUG_PANEL_ROUTE}/traces`),
  traceDetail: (id: string) => getJson<DebugTrace>(`${DEBUG_PANEL_ROUTE}/traces/${encodeURIComponent(id)}`),
  clearTraces: async () => {
    const response = await fetch(`${DEBUG_PANEL_ROUTE}/traces`, { method: "DELETE" });
    if (!response.ok) throw new Error(`clear traces failed: ${response.status}`);
  },
  sessions: () => getJson<DebugSessionList>(`${DEBUG_PANEL_ROUTE}/sessions`),
  sessionDetail: (personId: string, sessionId: string, actor: string) =>
    getJson<DebugSessionDetail>(
      `${DEBUG_PANEL_ROUTE}/sessions/${encodeURIComponent(personId)}/${encodeURIComponent(sessionId)}/${encodeURIComponent(actor)}`
    ),
  status: () => getJson<DebugStatus>(`${DEBUG_PANEL_ROUTE}/status`),
  config: () => getJson<DebugConfigState>(`${DEBUG_PANEL_ROUTE}/config`),
  patchConfig: async (values: Record<string, unknown>) => {
    const response = await fetch(`${DEBUG_PANEL_ROUTE}/config`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ values }),
    });
    const body = (await response.json()) as DebugConfigState & {
      success?: boolean;
      errors?: Record<string, string>;
      error?: string;
    };
    if (!response.ok) {
      const error = new Error(body.error || "保存失败");
      Object.assign(error, { body });
      throw error;
    }
    return body;
  },
};
