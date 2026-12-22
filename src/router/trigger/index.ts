// 统一触发配置和按用户隔离的末次编辑防抖。每个来源持有自己的触发器实例。
import type { AgentRunOptions } from "../../agent/agents/main-agent/output";

export interface AgentTriggerConfig extends AgentRunOptions {
  debounceMs: number;
}

/** 业务触发附带的生命周期契约，运输层只调用钩子，不解释业务状态。 */
export interface TriggerDelivery {
  key?: string;
  revision?: string | number;
  archive?: boolean;
  interruptible?: boolean;
  progress?: boolean;
  cachedReply?: string;
  cachedSessionId?: string;
  start?: () => void;
  prepare?: () => TriggerPreparation | undefined;
  valid?: () => boolean;
  saveReply?: (text: string, sessionId?: string) => void;
  finish?: (result: TriggerResult) => void;
}

export interface TriggerResult {
  status: "completed" | "skipped" | "failed";
  invoked: boolean;
  sent: boolean;
  messageId: number | null;
  silent: boolean;
  error?: string;
}

export interface TriggerPreparation {
  instruction?: string;
  executeTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
  acknowledge?: () => void;
  release?: () => void;
}

export interface PrecedingTriggerMessage {
  text: string;
  claim(): (() => void) | undefined;
  acknowledge(): void;
}

let beforePrivateChat: ((userId: string) => PrecedingTriggerMessage | undefined) | undefined;
export function registerBeforePrivateChat(callback: typeof beforePrivateChat): () => void {
  beforePrivateChat = callback;
  return () => { if (beforePrivateChat === callback) beforePrivateChat = undefined; };
}
export function takeBeforePrivateChat(userId: string) { return beforePrivateChat?.(userId); }

export function triggerConfig(overrides: Partial<AgentTriggerConfig> = {}): AgentTriggerConfig {
  const options: AgentTriggerConfig = {
    readContext: true, writeContext: true, invokeAgent: true,
    tools: "all", multiTurn: true, debounceMs: 0, ...overrides,
  };
  if (!Number.isSafeInteger(options.debounceMs) || options.debounceMs < 0 || options.debounceMs > 2147483647) {
    throw new RangeError("debounceMs");
  }
  if (options.forceSilent) options.invokeAgent = false;
  return options;
}

export function createTrigger<T>(options: Partial<AgentTriggerConfig>,
  dispatch: (userId: string, events: readonly T[], config: AgentTriggerConfig) => void) {
  const config = triggerConfig(options);
  const pending = new Map<string, { events: T[]; timer: ReturnType<typeof setTimeout> }>();
  function cancel(userId: string) {
    const batch = pending.get(userId);
    if (batch) clearTimeout(batch.timer);
    pending.delete(userId);
  }
  return {
    emit(userId: string, event: T, editedAt = Date.now()) {
      const previous = pending.get(userId);
      cancel(userId);
      const events = previous?.events ?? [];
      events.push(event);
      const delay = editedAt + config.debounceMs - Date.now();
      if (delay <= 0) return dispatch(userId, events, config);
      const timer = setTimeout(() => {
        pending.delete(userId);
        dispatch(userId, events, config);
      }, delay);
      pending.set(userId, { events, timer });
    },
    cancel,
    stop() { for (const userId of pending.keys()) cancel(userId); },
  };
}
