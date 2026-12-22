/** 定义电脑活动识别、会话合并和 LifeRecord 写入的数据结构。 */

export type AppHandling = "recordable" | "ignored" | "unknown";
export type LifeRecordCategory = "gaming" | "creative_work" | "development" | "work" | "meeting" | "media" | "other";

export interface AppIdentity {
  /** 同一应用有多个进程时，优先保留信息更具体的名称。 */
  namePriority?: number;
  fingerprint: string;
  executable: string;
  displayName: string;
  handling: AppHandling;
  category?: LifeRecordCategory;
  confidence: number;
  source: "builtin" | "rule" | "ai" | "user";
}

export interface ProcessSnapshot {
  pid?: number;
  reason?: string;
  observedAt: string;
  executable: string;
  path?: string;
  publisher?: string;
  windowTitle?: string;
  isForeground: boolean;
  inputActive?: boolean;
  fullscreen?: boolean;
}

export interface ActivitySession {
  app: AppIdentity;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  confidence: number;
  foregroundSeconds: number;
  inputSeconds?: number;
  evidence: string;
  sourceRef: string;
}

export interface ActivityRecordWriter {
  write(userId: string, session: ActivitySession): Promise<void> | void;
}
