/**
 * 话题队列：内存缓存 + 原子持久化。
 * 存储路径：data/{userId}/topic-queue.json
 */

import fs from "fs";
import path from "path";
import { config } from "../../config/output";
import { nowISO } from "../../utils/time-utils";

let storageRoot = path.resolve(process.cwd(), "data");

export type PersistDecision = "yes" | "ask" | "no";

/** 话题沉淀过的知识库条目引用（folderPath 不带 .md，fileName 带 .md）。 */
export interface TopicEntryRef {
  folderPath: string;
  fileName: string;
  title: string;
}

export interface TopicEntry {
  topic: string;
  source: string;
  summary: string;
  createdAt: string;
  persist: PersistDecision;
  askMessageId?: number;
  sessionIds?: string[];
  /** 已成功标注的对话轮数；旧话题在回填前仅统计新增轮次。 */
  dialogueCount?: number;
  /** 用 main session 与用户消息 ID 去重，避免重复工具调用重复计数。 */
  countedRoundIds?: string[];
  /** 该话题写过的知识库条目；一个条目可以同时属于多个话题（多对多）。 */
  entries?: TopicEntryRef[];
}

// ====== 内存缓存 ======

const cache = new Map<string, TopicEntry[]>();

function cacheKey(userId: string): string {
  return userId;
}

function filePath(userId: string): string {
  return path.join(storageRoot, userId, "topic-queue.json");
}

function load(userId: string, sessionId: string): TopicEntry[] {
  void sessionId;
  const key = cacheKey(userId);
  if (cache.has(key)) return cache.get(key)!;
  const fp = filePath(userId);
  if (!fs.existsSync(fp)) {
    cache.set(key, []);
    return [];
  }
  try {
    const data = JSON.parse(fs.readFileSync(fp, "utf-8"));
    cache.set(key, data);
    return data;
  } catch {
    cache.set(key, []);
    return [];
  }
}

function save(userId: string, sessionId: string, data: TopicEntry[]): void {
  void sessionId;
  const fp = filePath(userId);
  const dir = path.dirname(fp);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = fp + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmp, fp);
  cache.set(cacheKey(userId), data);
}

// ====== 对外接口 ======

export function pushTopic(
  userId: string, sessionId: string,
  topic: string, source: string, summary: string,
  persist: PersistDecision, askMessageId?: number
): boolean {
  const data = load(userId, sessionId);
  const existing = data.find((t) => t.topic === topic);
  if (existing) {
    existing.source = source;
    existing.summary = summary;
    existing.persist = persist;
    if (askMessageId !== undefined) existing.askMessageId = askMessageId;
    rememberTopicSession(existing, sessionId);
    save(userId, sessionId, data);
    return false;
  }
  const entry: TopicEntry = { topic, source, summary, createdAt: nowISO(), persist, askMessageId };
  rememberTopicSession(entry, sessionId);
  data.push(entry);
  save(userId, sessionId, data);
  return true;
}

export function pullActive(userId: string, sessionId: string): TopicEntry[] {
  return load(userId, sessionId).filter((t) => t.persist === "yes");
}

export function findByAskMessageId(userId: string, sessionId: string, messageId: number): TopicEntry | undefined {
  return load(userId, sessionId).find((t) => t.askMessageId === messageId);
}

export function flush(userId: string, sessionId: string): void {
  save(userId, sessionId, load(userId, sessionId));
}

export function getAllTopics(userId: string, sessionId: string): TopicEntry[] {
  return load(userId, sessionId);
}

/** 仅在 main 对话轮次标注成功后计数；同一轮重复调用不增加。 */
export function countTopicDialogue(userId: string, sessionId: string, topic: string, userMessageId: string): boolean {
  if (!sessionId.trim() || !userMessageId.trim()) return false;
  const roundId = `${sessionId}:${userMessageId}`;
  const data = load(userId, sessionId);
  const entry = data.find((item) => item.topic === topic);
  if (!entry) return false;
  const ids = Array.isArray(entry.countedRoundIds) ? entry.countedRoundIds : [];
  if (ids.includes(roundId)) return false;
  ids.push(roundId);
  entry.countedRoundIds = ids;
  entry.dialogueCount = (entry.dialogueCount ?? 0) + 1;
  rememberTopicSession(entry, sessionId);
  save(userId, sessionId, data);
  return true;
}

export function topicQueueText(userId: string, sessionId: string): string {
  const allTopics = getAllTopics(userId, sessionId);
  const activeTopics = allTopics.filter((t) => t.persist === "yes" || t.persist === "ask");
  if (allTopics.length === 0) return "当前追踪话题：暂无";
  if (activeTopics.length === 0) return "";

  const fullCount = Math.max(0, Math.floor(config.agent.topicAttentionFullCount));
  const titleCount = Math.max(0, Math.floor(config.agent.topicAttentionTitleCount));
  const fullTopics = fullCount > 0 ? activeTopics.slice(-fullCount) : [];
  const titleTopics = titleCount > 0
    ? activeTopics.slice(Math.max(0, activeTopics.length - fullCount - titleCount), activeTopics.length - fullCount)
    : [];

  const fullLines = fullTopics.map((t) =>
    `- ${t.topic} [${t.persist}] ${t.createdAt} | 来源：${t.source} | 摘要：${t.summary}`
  );
  const titleLines = titleTopics.map((t) => `- ${t.topic}`);

  return [
    fullLines.length > 0
      ? `当前追踪话题（完整 ${fullLines.length} 条）\n${fullLines.join("\n")}`
      : "",
    titleLines.length > 0
      ? `更早追踪话题（仅标题 ${titleLines.length} 条）\n${titleLines.join("\n")}`
      : "",
  ].filter(Boolean).join("\n");
}

export function clearTopicQueueCacheForTest(): void {
  cache.clear();
}

/** 测试用：把 topic queue 存储根目录指向临时目录，并清空内存缓存。 */
export function setTopicQueueStorageRootForTest(nextRoot: string): void {
  storageRoot = path.resolve(nextRoot);
  cache.clear();
}

/** 测试用：恢复默认存储根目录。 */
export function clearTopicQueueStoreForTest(): void {
  storageRoot = path.resolve(process.cwd(), "data");
  cache.clear();
}

/**
 * 把一次条目写入登记到话题下（多对多：同一话题可登记多条，同一条目可出现在多个话题下）。
 * 话题不存在或已登记同一条目时返回 false。
 */
export function addTopicEntryRef(
  userId: string,
  sessionId: string,
  topic: string,
  ref: TopicEntryRef
): boolean {
  const normalizedTopic = topic.trim();
  if (!normalizedTopic || !ref.title.trim()) return false;

  const data = load(userId, sessionId);
  const entry = data.find((item) => item.topic === normalizedTopic);
  if (!entry) return false;

  const entries = Array.isArray(entry.entries) ? entry.entries : [];
  const exists = entries.some((item) =>
    item.title === ref.title && item.folderPath === ref.folderPath && item.fileName === ref.fileName
  );
  if (exists) {
    entry.entries = entries;
    return false;
  }

  entries.push({ folderPath: ref.folderPath, fileName: ref.fileName, title: ref.title });
  entry.entries = entries;
  save(userId, sessionId, data);
  return true;
}

/** 从话题下移除一个条目引用（按标题匹配）。 */
export function removeTopicEntryRef(
  userId: string,
  sessionId: string,
  topic: string,
  title: string
): boolean {
  const normalizedTopic = topic.trim();
  const normalizedTitle = title.trim();
  if (!normalizedTopic || !normalizedTitle) return false;

  const data = load(userId, sessionId);
  const entry = data.find((item) => item.topic === normalizedTopic);
  const entries = Array.isArray(entry?.entries) ? entry!.entries! : [];
  const next = entries.filter((item) => item.title !== normalizedTitle);
  if (!entry || next.length === entries.length) return false;

  entry.entries = next;
  save(userId, sessionId, data);
  return true;
}

/** 反查：某个条目引用出现在哪些话题下（多对多）。 */
export function findTopicsOfEntry(
  userId: string,
  sessionId: string,
  ref: { folderPath: string; fileName: string; title: string }
): string[] {
  return load(userId, sessionId)
    .filter((entry) =>
      (entry.entries ?? []).some((item) =>
        item.title === ref.title && item.folderPath === ref.folderPath && item.fileName === ref.fileName
      )
    )
    .map((entry) => entry.topic);
}

function rememberTopicSession(entry: TopicEntry, sessionId: string): void {
  const normalized = sessionId.trim();
  if (!normalized) return;
  const sessionIds = Array.isArray(entry.sessionIds) ? entry.sessionIds : [];
  if (!sessionIds.includes(normalized)) sessionIds.push(normalized);
  entry.sessionIds = sessionIds;
}
