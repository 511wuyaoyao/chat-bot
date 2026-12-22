/** 启动 Windows 前台监控脚本并把快照交给电脑活动记录器。 */

import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import path from "node:path";
import { logger } from "../../utils/output";
import { config } from "../../config/output";
import { ActivityRecorder } from "./recorder";
import { scheduleLifeRecordWriter } from "./liferecord-writer";
import { classifyProcess } from "./app-classifier";
import type { ProcessSnapshot } from "./types";

export class WindowsActivityMonitor {
  private child?: ChildProcess;
  private receiving = false;
  private failed = false;
  private stopped = false;
  private restartTimer?: NodeJS.Timeout;
  private readonly recorder: ActivityRecorder;
  private journal?: ReturnType<typeof logger.rollingDay>;

  constructor(private readonly userId: string) {
    this.recorder = new ActivityRecorder(userId, scheduleLifeRecordWriter,
      () => config.activity.graceSeconds,
      error => logger.error("电脑活动结算失败", { error: String(error) }),
      () => config.activity.minMinutes,
      (event, details) => this.journal?.write(event, details));
  }

  start(): () => void {
    if (process.platform !== "win32") {
      logger.warn("电脑活动监控仅支持 Windows，已跳过");
      return () => this.stop();
    }
    this.stopped = false;
    if (!/^[A-Za-z0-9_-]+$/.test(this.userId)) throw new Error("invalid_user_id");
    this.journal = logger.rollingDay(path.resolve("data", this.userId, "activity", "logs"));
    this.journal.write("monitor_started", { ...config.activity });
    this.spawnScript();
    return () => this.stop();
  }

  stop(): void {
    this.stopped = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.child?.kill();
    this.child = undefined;
    try { this.recorder.flush(new Date().toISOString(), "shutdown"); }
    finally {
      this.journal?.write("monitor_stopped");
      this.journal?.close();
    }
  }

  private spawnScript(): void {
    if (this.stopped) return;
    const script = path.join(process.cwd(), "tools", "activity-recorder", "windows-foreground-monitor.ps1");
    this.receiving = this.failed = false;
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
      "-ParentId", String(process.pid)], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    this.journal?.write("listener_spawn", { pid: child.pid });
    child.stderr.on("data", () => this.journal?.write("listener_stderr"));
    child.once("error", error => this.journal?.write("listener_error", { error: error.name }));
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => { if (child === this.child) this.handleLine(line); });
    child.stderr.on("data", (data) => logger.warn("电脑活动监控脚本错误", { error: String(data).trim() }));
    child.once("error", error => logger.warn("电脑活动监控进程异常", { error: error.message }));
    child.once("close", (code) => {
      if (this.child !== child || this.stopped) return;
      this.journal?.write("listener_exit", { code, retryMs: 5000 });
      logger.warn("电脑活动监控脚本退出，将在 5 秒后重启", { code });
      this.restartTimer = setTimeout(() => this.spawnScript(), 5000);
      try { this.recorder.flush(new Date().toISOString(), "listener_exit"); }
      catch (error) { logger.error("电脑活动结算失败", { error: String(error) }); }
    });
  }

  private handleLine(line: string): void {
    try {
      const snapshot = JSON.parse(line) as ProcessSnapshot & { error?: string; boundary?: boolean };
      if (snapshot.error) {
        this.journal?.write("snapshot_error");
        if (!this.failed) logger.warn("电脑活动采样失败", { error: snapshot.error });
        this.failed = true;
        return;
      }
      if (snapshot.boundary) {
        this.journal?.write("boundary", { reason: snapshot.reason, observedAt: snapshot.observedAt });
        this.recorder.flush(snapshot.observedAt, snapshot.reason ?? "boundary");
        return;
      }
      const identity = classifyProcess(snapshot);
      this.recorder.ingest(snapshot, identity);
      if (!snapshot.isForeground) return;
      if (!this.receiving || this.failed) {
        logger.info("电脑活动监听已接收前台事件", { userId: this.userId, graceSeconds: config.activity.graceSeconds });
        this.receiving = true;
        this.failed = false;
      }
    } catch (error) {
      this.journal?.write("processing_error", { error: error instanceof Error ? error.name : "unknown" });
      logger.warn("电脑活动监控快照处理失败", { error: error instanceof Error ? error.name : "unknown" });
    }
  }
}

export function resolveActivityUserId(): string | undefined {
  const configured = process.env.ACTIVITY_RECORDER_USER_ID?.trim();
  if (configured) return configured;
  const users = config.qq.users;
  if (users.length === 1) return users[0].id;
  if (users.length > 1) logger.warn("电脑活动监控未启动：存在多个用户，请设置 ACTIVITY_RECORDER_USER_ID");
  return undefined;
}
