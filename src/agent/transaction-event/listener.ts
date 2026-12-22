/**
 * TransactionEvent 持久化监听器
 * 监听运行期事件，按保留规则写入会话事务日志。
 */

import fs from "fs";
import path from "path";
import { onTransactionEvent, TransactionEvent } from "./event";
import { config } from "../../config/output";

let storageRoot = path.resolve(process.cwd(), "data");

const WRITE_TOOLS = new Set([
  "push_topic",
  "add_entry",
  "update_entry",
  "delete_entry",
  "create_folder",
  "update_folder",
  "delete_folder",
  "delete_file",
]);

const READ_EVIDENCE_TOOLS = new Set([
  "get_entry",
]);

const cache = new Map<string, TransactionEvent[]>();

function cacheKey(userId: string, mainSessionId: string): string {
  return `${userId}::${mainSessionId}`;
}

function filePath(userId: string, mainSessionId: string): string {
  return path.join(storageRoot, userId, "session", mainSessionId, "transaction-events.json");
}

function legacyFilePath(userId: string, mainSessionId: string): string {
  return path.join(storageRoot, userId, "session", mainSessionId, "transactions.json");
}

/** 测试用：把事件存储根目录指向临时目录，并清空内存缓存。 */
export function setTransactionEventStorageRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
  cache.clear();
}

/** 测试用：恢复默认存储根目录。 */
export function clearTransactionEventStoreForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
  cache.clear();
}

function load(userId: string, mainSessionId: string): TransactionEvent[] {
  const key = cacheKey(userId, mainSessionId);
  if (cache.has(key)) return cache.get(key)!;

  const fp = fs.existsSync(filePath(userId, mainSessionId))
    ? filePath(userId, mainSessionId)
    : legacyFilePath(userId, mainSessionId);
  if (!fs.existsSync(fp)) {
    cache.set(key, []);
    return [];
  }

  try {
    const data = JSON.parse(fs.readFileSync(fp, "utf-8"));
    const events = Array.isArray(data) ? data : [];
    cache.set(key, events);
    return events;
  } catch {
    cache.set(key, []);
    return [];
  }
}

function save(userId: string, mainSessionId: string, events: TransactionEvent[]): void {
  const fp = filePath(userId, mainSessionId);
  const dir = path.dirname(fp);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const trimmed = events.slice(-config.agent.transactionEventMaxKeep);
  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), "utf-8");
  fs.renameSync(tmp, fp);
  cache.set(cacheKey(userId, mainSessionId), trimmed);
}

export function persistTransactionEvent(event: TransactionEvent): TransactionEvent {
  const events = load(event.userId, event.mainSessionId);
  const next: TransactionEvent = {
    ...event,
    id: event.id || `${Date.now()}_${events.length + 1}`,
    createdAt: event.createdAt || new Date().toISOString().replace("T", " ").slice(0, 19),
  };
  events.push(next);
  save(event.userId, event.mainSessionId, events);
  return next;
}

export function recentTransactionEvents(
  userId: string,
  mainSessionId: string,
  limit = 3
): TransactionEvent[] {
  // slice(-0) 会取整段，非正数直接返回空列表。
  if (!(limit > 0)) return [];
  return load(userId, mainSessionId)
    .filter((event) => !isInternalDataTarget(event.args))
    .slice(-limit);
}

function shouldPersist(event: TransactionEvent): boolean {
  if (typeof event.toolName !== "string") return false;
  if (isInternalDataTarget(event.args)) return false;

  if (event.actor === "main-agent") {
    return event.type === "tool.completed" && READ_EVIDENCE_TOOLS.has(event.toolName);
  }

  if (event.actor !== "topic-agent") return false;
  if (event.type !== "tool.completed" && event.type !== "tool.failed") return false;
  return WRITE_TOOLS.has(event.toolName);
}

function isInternalDataTarget(args: Record<string, unknown> | undefined): boolean {
  if (!args) return false;
  const rawParts = [
    args.folderPath,
    args.newFolder,
    args.fileName,
  ].filter((value): value is string => typeof value === "string");

  return rawParts.some((value) => {
    const normalized = value.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    return normalized === "session" ||
      normalized.startsWith("session/") ||
      normalized === "logs" ||
      normalized.startsWith("logs/");
  });
}

onTransactionEvent((event) => {
  if (shouldPersist(event)) persistTransactionEvent(event);
});

