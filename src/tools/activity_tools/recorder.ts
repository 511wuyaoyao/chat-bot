/** 根据前台切换事件累计有效时长，切出后只安排一次结算。 */
import { isBuiltinIgnored } from "./ignore-rules";
import type { ActivityRecordWriter, ActivitySession, AppIdentity, ProcessSnapshot } from "./types";

interface SessionState {
  app: AppIdentity;
  startAt: string;
  lastAt: string;
  foregroundMs: number;
}

export class ActivityRecorder {
  private active?: SessionState;
  private pending = new Map<string, { state: SessionState; deadline: number; timer: NodeJS.Timeout }>();

  constructor(private readonly userId: string, private readonly writer: ActivityRecordWriter,
    private readonly graceSeconds = () => 90,
    private readonly onError: (error: unknown) => void = error => { throw error; },
    private readonly minMinutes = () => 10,
    private readonly trace: (event: string, details: Record<string, unknown>) => void = () => {}) {}

  ingest(snapshot: ProcessSnapshot, identity?: AppIdentity): ActivitySession | undefined {
    const at = snapshot.observedAt;
    const now = Date.parse(at);
    if (!Number.isFinite(now)) { this.trace("invalid_timestamp", {}); return; }
    const current = this.active;
    const ignored = isBuiltinIgnored(snapshot.executable, snapshot.path);
    const app = snapshot.isForeground && identity?.handling === "recordable" && identity.category &&
      !ignored ? identity : undefined;
    this.trace("foreground", {
      observedAt: at, executable: snapshot.executable, pid: snapshot.pid, reason: snapshot.reason,
      isForeground: snapshot.isForeground, handling: ignored ? "ignored" : identity?.handling ?? "unknown",
      category: app?.category, confidence: app?.confidence, previous: current?.app.executable,
      startedAt: current?.startAt,
    });
    let completed: ActivitySession | undefined;
    for (const [key, entry] of this.pending) {
      if (now >= entry.deadline) completed = this.expire(key, "grace_expired") ?? completed;
    }
    if (current) {
      this.advance(at);
      const key = current.app.fingerprint;
      if (key === app?.fingerprint) {
        if ((app.namePriority ?? 0) > (current.app.namePriority ?? 0)) current.app = app;
        return completed;
      }
      this.active = undefined;
      const delay = this.graceSeconds() * 1000;
      if (!delay) completed = this.finish(current, "no_grace") ?? completed;
      else {
        const deadline = now + delay;
        this.trace("grace_started", { executable: current.app.executable, leftAt: at,
          foregroundMs: current.foregroundMs, deadline: new Date(deadline).toISOString() });
        const timer = setTimeout(() => {
          try { this.expire(key, "grace_expired"); } catch (error) { this.onError(error); }
        }, delay);
        timer.unref();
        this.pending.set(key, { state: current, timer, deadline });
      }
    }
    const returning = app && this.pending.get(app.fingerprint);
    if (app && returning) {
      clearTimeout(returning.timer);
      this.pending.delete(app.fingerprint);
      this.active = returning.state;
      if ((app.namePriority ?? 0) > (this.active.app.namePriority ?? 0)) this.active.app = app;
      this.trace("resumed", { executable: app.executable, observedAt: at,
        gapMs: now - Date.parse(this.active.lastAt), foregroundMs: this.active.foregroundMs });
      this.active.lastAt = at;
    }
    if (app && !this.active) {
      this.active = { app, startAt: at, lastAt: at, foregroundMs: 0 };
      this.trace("session_started", { executable: app.executable, category: app.category, startedAt: at });
    }
    return completed;
  }

  private advance(at: string): void {
    const current = this.active;
    if (!current) return;
    const elapsed = Date.parse(at) - Date.parse(current.lastAt);
    if (elapsed < 0) return;
    current.foregroundMs += elapsed;
    current.lastAt = at;
  }

  private expire(key: string, reason: string) {
    const entry = this.pending.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(key);
    return this.finish(entry.state, reason);
  }

  flush(at?: string, reason = "flush"): ActivitySession | undefined {
    let completed: ActivitySession | undefined;
    for (const key of this.pending.keys()) completed = this.expire(key, reason) ?? completed;
    if (at) this.advance(at);
    const current = this.active;
    this.active = undefined;
    return current ? this.finish(current, reason) ?? completed : completed;
  }

  private finish(current: SessionState, reason: string): ActivitySession | undefined {
    const minimumMs = this.minMinutes() * 60_000;
    const summary = { executable: current.app.executable, category: current.app.category,
      startedAt: current.startAt, endedAt: current.lastAt, foregroundMs: current.foregroundMs, minimumMs, reason };
    if (current.foregroundMs < minimumMs) {
      this.trace("discarded_too_short", summary);
      return;
    }
    const session: ActivitySession = {
      app: current.app, startAt: current.startAt, endAt: current.lastAt,
      durationMinutes: Math.round(current.foregroundMs / 60000),
      confidence: current.app.confidence, foregroundSeconds: Math.floor(current.foregroundMs / 1000),
      evidence: "foreground events",
      sourceRef: `desktop:${current.app.fingerprint}:${current.startAt}`,
    };
    const failed = (error: unknown) => this.trace("write_failed", { ...summary,
      error: error instanceof Error ? error.name : "unknown" });
    try {
      const pending = this.writer.write(this.userId, session);
      if (pending) void pending.then(() => this.trace("write_completed", summary), error => {
        failed(error);
        this.onError(error);
      });
      else this.trace("write_completed", summary);
    } catch (error) {
      failed(error);
      throw error;
    }
    return session;
  }
}
