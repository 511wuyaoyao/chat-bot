/**
 * get_topic_context 工具 — 精确读取话题历史，未命中时返回相近候选。
 */

import { GET_TOPIC_CONTEXT_DEFINITION } from "../../prompt/tools/topic";

import fs from "fs";
import path from "path";
import { config } from "../../config/output";
import { getAllTopics, TopicEntry } from "../../agent/attention/topic_queue";
import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import type { StoredMessage } from "../../agent/session/utils/types";

const DATA_ROOT = path.resolve(process.cwd(), "data");
const MAX_CANDIDATES = 5;
const CANDIDATE_SUMMARY_CHARS = 120;

interface TopicContextMessage {
  role: StoredMessage["role"];
  content: string | null;
  message_id?: string;
  timestamp?: number;
  topic?: string;
}

interface TopicContextSegment {
  messages: TopicContextMessage[];
}

interface TopicContextSession {
  sessionId: string;
  segments: TopicContextSegment[];
}

function getTopicContextTool(): ToolHandler {
  return {
    definition: GET_TOPIC_CONTEXT_DEFINITION,
    async execute(args: Record<string, unknown>, userId: string) {
      const topic = String(args.topic ?? "").trim();
      if (!topic) return { found: false, topic };

      const topics = getAllTopics(userId, "");
      const entry = topics.find((item) => item.topic === topic);
      if (!entry) return { found: false, topic, candidates: findTopicCandidates(topics, topic) };

      const maxSessions = limitFromArg(args.maxSessions, config.agent.topicContextMaxSessions);
      const maxSegments = limitFromArg(args.maxSegments, config.agent.topicContextMaxSegments);
      const sessionIds = maxSessions > 0 ? normalizedSessionIds(entry).slice(-maxSessions) : [];
      const sessions = collectTopicSessions(userId, topic, sessionIds, maxSegments);

      return {
        found: true,
        topic: publicTopic(entry),
        sessions,
      };
    },
  };
}

function findTopicCandidates(topics: TopicEntry[], query: string): Array<Pick<TopicEntry, "topic" | "persist"> & { summary: string }> {
  const needle = query.toLocaleLowerCase();
  return topics
    .map((entry, index) => ({ entry, index, score: topicMatchScore(entry, needle) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.index - a.index)
    .slice(0, MAX_CANDIDATES)
    .map(({ entry }) => ({
      topic: entry.topic,
      summary: entry.summary.slice(0, CANDIDATE_SUMMARY_CHARS),
      persist: entry.persist,
    }));
}

function topicMatchScore(entry: TopicEntry, needle: string): number {
  const name = entry.topic.toLocaleLowerCase();
  if (name.startsWith(needle)) return 3;
  if (name.includes(needle)) return 2;
  if (entry.source.toLocaleLowerCase().includes(needle) || entry.summary.toLocaleLowerCase().includes(needle)) return 1;
  return 0;
}

function limitFromArg(value: unknown, fallback: number): number {
  const raw = typeof value === "number" ? value : Number(value);
  const selected = Number.isFinite(raw) ? raw : fallback;
  return Math.max(0, Math.floor(selected));
}

function normalizedSessionIds(entry: TopicEntry): string[] {
  if (!Array.isArray(entry.sessionIds)) return [];
  return entry.sessionIds
    .map((item) => String(item).trim())
    .filter(Boolean);
}

function publicTopic(entry: TopicEntry): Pick<TopicEntry, "topic" | "source" | "summary" | "persist" | "createdAt" | "sessionIds" | "dialogueCount"> {
  return {
    topic: entry.topic,
    source: entry.source,
    summary: entry.summary,
    persist: entry.persist,
    createdAt: entry.createdAt,
    sessionIds: normalizedSessionIds(entry),
    dialogueCount: entry.dialogueCount,
  };
}

function collectTopicSessions(
  userId: string,
  topic: string,
  sessionIds: string[],
  maxSegments: number
): TopicContextSession[] {
  if (maxSegments <= 0 || sessionIds.length === 0) return [];

  const collected: Array<{ sessionId: string; segment: TopicContextSegment }> = [];
  for (const sessionId of sessionIds) {
    const segments = extractTopicSegments(readMainContext(userId, sessionId), topic);
    for (const segment of segments) collected.push({ sessionId, segment });
  }

  const selected = collected.slice(-maxSegments);
  const grouped = new Map<string, TopicContextSegment[]>();
  for (const item of selected) {
    const list = grouped.get(item.sessionId) ?? [];
    list.push(item.segment);
    grouped.set(item.sessionId, list);
  }

  return Array.from(grouped.entries()).map(([sessionId, segments]) => ({ sessionId, segments }));
}

function readMainContext(userId: string, sessionId: string): StoredMessage[] {
  const fp = safeMainContextPath(userId, sessionId);
  if (!fp || !fs.existsSync(fp)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(fp, "utf-8"));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function safeMainContextPath(userId: string, sessionId: string): string | null {
  const root = path.resolve(DATA_ROOT, userId, "session");
  const target = path.resolve(root, sessionId, "main", "context.json");
  if (!target.startsWith(root + path.sep)) return null;
  return target;
}

function extractTopicSegments(messages: StoredMessage[], topic: string): TopicContextSegment[] {
  const active = messages.filter((msg) => msg.deleted !== true);
  const segments: TopicContextSegment[] = [];
  const seenStarts = new Set<number>();

  for (let i = 0; i < active.length; i++) {
    if (active[i].topic !== topic) continue;

    const start = segmentStart(active, i);
    if (seenStarts.has(start)) continue;
    seenStarts.add(start);

    const end = segmentEnd(active, start);
    segments.push({
      messages: active.slice(start, end).map(toPublicMessage),
    });
  }

  return segments;
}

function segmentStart(messages: StoredMessage[], index: number): number {
  for (let i = index; i >= 0; i--) {
    if (messages[i].role === "user") return i;
  }
  return index;
}

function segmentEnd(messages: StoredMessage[], start: number): number {
  let end = start + 1;
  while (end < messages.length && messages[end].role !== "user") end++;
  return end;
}

function toPublicMessage(msg: StoredMessage): TopicContextMessage {
  return {
    role: msg.role,
    content: msg.content,
    message_id: msg.message_id,
    timestamp: msg.timestamp,
    topic: msg.topic,
  };
}

toolRegistry.register(getTopicContextTool());
