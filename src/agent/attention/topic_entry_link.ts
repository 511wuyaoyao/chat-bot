/**
 * topic ↔ 知识库条目 的关联实现（多对多、双向存储）。
 * - 条目侧：条目的「话题」字段保存归属话题名列表（「、」分隔），由这里在写入前合并。
 * - 话题侧：topic-queue.json 的话题条目保存 entries（该话题写过的条目），由这里在写入成功后登记。
 * 两侧都只在 topic-agent 明确 push 过话题之后才写入，不猜话题。
 */

import { findEntryField } from "../../tools/data_tools/output";
import { logger } from "../../utils/logger";
import { addTopicEntryRef, getAllTopics, removeTopicEntryRef, TopicEntryRef } from "./topic_queue";

export const ENTRY_TOPIC_FIELD = "话题";

const TOPIC_SEPARATOR = "、";

/** 会改动条目内容的工具（需要在写入前合并「话题」字段）。 */
export const ENTRY_WRITE_TOOLS = new Set(["add_entry", "update_entry"]);

/** 会删除条目的工具（需要把该条目从话题的 entries 里移除）。 */
const ENTRY_DELETE_TOOLS = new Set(["delete_entry"]);

/** 拆分条目「话题」字段里的多个话题名。 */
export function splitEntryTopics(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value
    .split(TOPIC_SEPARATOR)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** 把话题并入条目「话题」字段值：去重、保持原顺序、新话题追加在末尾。 */
export function mergeTopicIntoField(value: unknown, topic: string): string {
  const normalized = topic.trim();
  const topics = splitEntryTopics(value);
  if (normalized && !topics.includes(normalized)) topics.push(normalized);
  return topics.join(TOPIC_SEPARATOR);
}

/** 从条目「话题」字段值里移除一个话题。 */
export function removeTopicFromField(value: unknown, topic: string): string {
  const normalized = topic.trim();
  return splitEntryTopics(value)
    .filter((item) => item !== normalized)
    .join(TOPIC_SEPARATOR);
}

/**
 * 解析这次条目写入归属的话题。
 * 模型用工具参数 topic 显式指定、且该话题已存在时以它为准；否则回退到本轮最近一次 push_topic 的话题。
 */
export function resolveEntryWriteTopic(input: {
  args: Record<string, unknown>;
  userId: string;
  mainSessionId: string;
  fallbackTopic?: string;
}): string | undefined {
  const fallback = input.fallbackTopic?.trim() || undefined;
  const specified = typeof input.args.topic === "string" ? input.args.topic.trim() : "";
  if (!specified) return fallback;

  const known = getAllTopics(input.userId, input.mainSessionId).some((item) => item.topic === specified);
  if (known) return specified;

  logger.debug("条目写入指定的话题不存在，回退到本轮标注的话题", {
    specified_topic: specified,
    fallback_topic: fallback,
  });
  return fallback;
}

/** 写入前：把当前话题并入 args.fields 的「话题」字段（已有话题保留）。就地修改 args。 */
export function applyTopicToEntryArgs(input: {
  toolName: string;
  args: Record<string, unknown>;
  userId: string;
  topic: string;
}): void {
  const topic = input.topic.trim();
  if (!topic || !ENTRY_WRITE_TOOLS.has(input.toolName)) return;

  const fields = { ...((input.args.fields as Record<string, unknown>) ?? {}) };
  const title = String(input.args.title ?? "");
  const current = fields[ENTRY_TOPIC_FIELD] ?? (title ? findEntryField(input.userId, title, ENTRY_TOPIC_FIELD) : null);
  fields[ENTRY_TOPIC_FIELD] = mergeTopicIntoField(current, topic);
  input.args.fields = fields;
}

/** 写入成功后：登记 topic → 条目；删除条目时移除引用。返回是否发生变更。 */
export function linkTopicEntryAfterWrite(input: {
  userId: string;
  mainSessionId: string;
  topic: string;
  toolName: string;
  args: Record<string, unknown>;
  result: unknown;
}): boolean {
  const topic = input.topic.trim();
  if (!topic || !isSuccess(input.result)) return false;

  if (ENTRY_DELETE_TOOLS.has(input.toolName)) {
    const title = String(input.args.title ?? "");
    return Boolean(title) && removeTopicEntryRef(input.userId, input.mainSessionId, topic, title);
  }

  if (!ENTRY_WRITE_TOOLS.has(input.toolName)) return false;

  const ref = entryRefOf(input.result, input.args);
  if (!ref) return false;
  return addTopicEntryRef(input.userId, input.mainSessionId, topic, ref);
}

function isSuccess(result: unknown): boolean {
  return Boolean(result) && typeof result === "object" && (result as { success?: unknown }).success === true;
}

function entryRefOf(result: unknown, args: Record<string, unknown>): TopicEntryRef | null {
  const data = result as Record<string, unknown>;
  const title = String(data.title ?? args.title ?? "").trim();
  const folderPath = typeof data.folderPath === "string" ? data.folderPath : "";
  const fileName = typeof data.fileName === "string" ? data.fileName : "";
  if (!title || !fileName) return null;
  return { folderPath, fileName, title };
}
