/**
 * Debug React 前端使用的接口类型。
 */

import type { ConfigDraftValue } from "../contracts/output";
import type { OverduePalette } from "./utils/overdue-visuals";

export type AppSection = "home" | "settings" | "debug";
export type DebugView = "traces" | "sessions" | "status" | "config";
export type CalendarSoundTone = "soft" | "balanced" | "crisp";

export interface CalendarPreferences {
  dailyPanelWidth: number;
  pastDays: number;
  futureDays: number;
  soundEnabled: boolean;
  soundVolume: number;
  soundTone: CalendarSoundTone;
  dampingStrength: number;
  showCancelled: boolean;
  /** 桌面任务栏自动避让之外的额外底部留白，单位 px。 */
  desktopBottomExtra: number;
  /** 日历条目（色块、任务线与标记）的文字字号，单位 px。 */
  occurrenceFontSize: number;
  /** 日历条目的文字字重。 */
  occurrenceFontWeight: number;
  /** 日期头（周几与日期）的字号，单位 px。 */
  dayHeadFontSize: number;
  /** 日期头的文字字重。 */
  dayHeadFontWeight: number;
  /** 逾期区配色。两个基准色的完整 HSL，组内其余角色由 utils/overdue-palette 派生。 */
  overduePalette: OverduePalette;
}
export type ConfigDraft = Record<string, ConfigDraftValue | null>;
export type ConfigMessage = { kind: "ok" | "error"; text: string };

export interface VisibilityFilters {
  hideSource: boolean;
  hideTools: boolean;
  hideDeleted: boolean;
  topicOnly: boolean;
  hideThinking?: boolean;
}

export interface DebugTrace {
  id: string;
  createdAt?: string;
  updatedAt?: string;
  actor?: string;
  userId?: string;
  sessionId?: string;
  mainSessionId?: string;
  round?: number;
  model?: string;
  params?: Record<string, unknown>;
  messages?: DebugMessage[];
  tools?: unknown[];
  status?: "pending" | "completed" | "failed" | string;
  response?: unknown;
  error?: string;
  finishReason?: string | null;
  usage?: unknown;
  events?: Array<{ type: string; createdAt: string; data?: unknown }>;
  [key: string]: unknown;
}

export interface DebugMessage {
  role?: string;
  content?: string | Array<{ type: string; text?: string; [key: string]: unknown }>;
  thinking?: unknown;
  reasoning_content?: unknown;
  reasoning?: unknown;
  reason?: unknown;
  topic?: string;
  deleted?: boolean;
  deletedReason?: string;
  deletedAt?: string;
  compactionLayer?: 1 | 2 | 3 | 4 | "checkpoint";
  name?: string;
  tool_calls?: unknown;
  tool_call_id?: string;
  [key: string]: unknown;
}

export interface DebugSessionActorSummary {
  actor: "main" | "topic" | "exec";
  messageCount: number | null;
  activeMessageCount?: number | null;
  deletedCount: number | null;
  updatedAt: number | null;
  contextSize: number;
  contextPath: string;
}

export interface DebugSession {
  personId: string;
  userId?: string;
  sessionId: string;
  isCurrent?: boolean;
  totalMessageCount?: number;
  activeMessageCount?: number;
  deletedMessageCount?: number;
  updatedAt?: number | null;
  actors?: DebugSessionActorSummary[];
  messageCount?: number;
  messages?: DebugMessage[];
  [key: string]: unknown;
}

export interface DebugSessionDetail extends DebugSessionActorSummary {
  personId: string;
  userId?: string;
  sessionId: string;
  messages: DebugMessage[];
}

export type DebugSessionList = DebugSession[];

export interface DebugStatus {
  adapter?: string;
  uptimeSeconds?: number;
  memoryRss?: number;
  traceCount?: number;
  tokenCount?: number;
  errorRate?: number;
  [key: string]: unknown;
}

export type {
  ConfigDraftValue,
  DebugConfigField,
  DebugConfigGroup,
  DebugConfigOption,
  DebugConfigState,
  ScheduleDeliveryItem,
  ScheduleEventItem,
  ScheduleMarkerItem,
  ScheduleRecordItem,
  ScheduleSettings,
  ScheduleSnapshot,
  ScheduleTaskItem,
  ScheduleTimeRule,
  ScheduleUrgency,
  StatisticsSnapshot,
} from "../contracts/output";

export interface QQUserAccountDraft {
  platform: "napcat" | "qqbot-official";
  id: string;
  label?: string;
}

export interface QQUserDraft {
  id: string;
  name?: string;
  accounts: QQUserAccountDraft[];
  primaryAccount: QQUserAccountDraft;
  fields?: Record<string, unknown>;
}
