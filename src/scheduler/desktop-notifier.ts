/**
 * 常驻 Windows Toast 进程的通信、按钮回调与按 Delivery ID 持久去重。
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { setHomeDeliveryCompletion } from "../debug-panel/backend/output";
import { CALENDAR_MESSAGES } from "../messages";
import { logger } from "../utils/logger";

interface DesktopFire {
  deliveryId: string;
  ownerType: "event" | "task";
  title: string;
  scheduledAt: string;
}

interface HelperMessage {
  type?: string;
  action?: string;
  key?: string;
}

const helperPath = path.resolve(process.cwd(), "tools/desktop-toast/bin/Release/net9.0-windows10.0.22621.0/win-x64/Toast.exe");
const ledgerPath = path.resolve(process.cwd(), "data/desktop-toast-sent.json");
const pending = new Set<string>();
const sent = readLedger();
let helper: ChildProcessWithoutNullStreams | null = null;

/** Windows 子进程可能沿用本地代码页。按 UTF-16 码元转义，让管道只传 ASCII。 */
export function encodeToastCommand(command: Record<string, string>): string {
  return JSON.stringify(command).replace(/[^\x00-\x7f]/g,
    unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0")) + "\n";
}

export function showDesktopDeliveryToast(personId: string, fire: DesktopFire): void {
  if (process.platform !== "win32") return;
  const key = `${personId}:${fire.deliveryId}`;
  if (sent.has(key) || pending.has(key)) return;
  const child = ensureHelper();
  if (!child) return;
  pending.add(key);
  const type = fire.ownerType === "event" ? CALENDAR_MESSAGES.event : CALENDAR_MESSAGES.task;
  const body = CALENDAR_MESSAGES.desktopDeliveryBody(type, fire.title, fire.scheduledAt.slice(-5));
  child.stdin.write(encodeToastCommand({
    Key: key,
    Title: CALENDAR_MESSAGES.deliveryDue,
    Body: body,
    CompleteLabel: CALENDAR_MESSAGES.desktopDeliveryComplete,
    DismissLabel: CALENDAR_MESSAGES.desktopDeliveryDismiss,
  }));
}

export function stopDesktopDeliveryToasts(): void {
  helper?.stdin.end();
  helper = null;
  pending.clear();
}

function ensureHelper(): ChildProcessWithoutNullStreams | null {
  if (helper) return helper;
  if (!existsSync(helperPath)) {
    logger.error("桌面通知发送器缺失", { helperPath });
    return null;
  }
  const child = spawn(helperPath, [], { windowsHide: true, stdio: "pipe" });
  helper = child;
  const lines = createInterface({ input: child.stdout });
  lines.on("line", handleHelperMessage);
  child.stderr.on("data", (data: Buffer) => logger.error("Windows 通知发送器错误", { error: data.toString("utf8") }));
  child.on("error", (error) => logger.error("Windows 通知发送器启动失败", { error: String(error) }));
  child.on("exit", (code) => {
    if (helper === child) helper = null;
    pending.clear();
    if (code !== 0) logger.error("Windows 通知发送器退出", { code });
  });
  return child;
}

function handleHelperMessage(line: string): void {
  let message: HelperMessage;
  try { message = JSON.parse(line) as HelperMessage; } catch { return; }
  const key = message.key;
  if (!key) return;
  if (message.type === "shown" && pending.has(key)) {
    pending.delete(key);
    sent.add(key);
    saveLedger();
    return;
  }
  if (message.type !== "action" || !sent.has(key) || message.action !== "complete") return;
  const separator = key.indexOf(":");
  if (separator <= 0) return;
  const personId = key.slice(0, separator);
  const deliveryId = key.slice(separator + 1);
  try {
    const result = setHomeDeliveryCompletion(personId, deliveryId, true);
    if (!result.success) logger.error("系统通知完成交付失败", { personId, deliveryId, error: result.error });
  } catch (error) {
    logger.error("系统通知完成交付失败", { personId, deliveryId, error: String(error) });
  }
}

function saveLedger(): void {
  try {
    mkdirSync(path.dirname(ledgerPath), { recursive: true });
    const temporary = `${ledgerPath}.tmp`;
    writeFileSync(temporary, JSON.stringify([...sent].slice(-1000)), "utf8");
    renameSync(temporary, ledgerPath);
  } catch (error) {
    logger.error("桌面通知去重记录写入失败", { error: String(error) });
  }
}

function readLedger(): Set<string> {
  try {
    const value: unknown = JSON.parse(readFileSync(ledgerPath, "utf8"));
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}
