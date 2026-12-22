/**
 * 测试 get_topic_context 工具按 topic 索引回捞 main 会话历史。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { config } from "../src/config/output";
import { toolRegistry } from "../src/agent/tool-registry";
import { pushTopic, clearTopicQueueCacheForTest } from "../src/agent/attention/topic_queue";
import { set } from "../src/agent/session/set";
import "../src/tools/topic_tools/get-topic-context";

const DATA_ROOT = path.resolve(process.cwd(), "data");

interface TopicContextResult {
  found: boolean;
  topic?: string | {
    topic: string;
    summary: string;
    sessionIds: string[];
  };
  candidates?: Array<{ topic: string; summary: string; persist: string }>;
  sessions?: Array<{
    sessionId: string;
    segments: Array<{
      messages: Array<Record<string, unknown>>;
    }>;
  }>;
}

function testUserId(name: string): string {
  return `topic_context_tool_test_${name}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function mainDir(userId: string, sessionId: string): string {
  return path.join(DATA_ROOT, userId, "session", sessionId, "main");
}

function cleanupUser(userId: string): void {
  clearTopicQueueCacheForTest();
  fs.rmSync(path.join(DATA_ROOT, userId), { recursive: true, force: true });
}

test("get_topic_context 返回 topic 描述和对应 main 会话段", async () => {
  const userId = testUserId("found");
  try {
    pushTopic(userId, "session_a", "Blender 几何节点", "单测", "节点学习计划", "yes");
    set("session_a", { role: "user", content: "想学几何节点", message_id: "u-1", topic: "Blender 几何节点" }, mainDir(userId, "session_a"));
    set("session_a", {
      role: "assistant",
      content: "可以先学实例化。",
      message_id: "a-1",
      topic: "Blender 几何节点",
      usage: { prompt_tokens: 1 },
      reasoning_content: "内部推理",
      model: "debug-model",
      finish_reason: "stop",
    }, mainDir(userId, "session_a"));
    set("session_a", { role: "user", content: "别的话题", message_id: "u-2", topic: "其他" }, mainDir(userId, "session_a"));

    const result = await toolRegistry.execute("get_topic_context", { topic: "Blender 几何节点" }, userId) as TopicContextResult;

    assert.equal(result.found, true);
    assert.equal(typeof result.topic === "object" && result.topic.summary, "节点学习计划");
    assert.deepEqual(typeof result.topic === "object" && result.topic.sessionIds, ["session_a"]);
    assert.equal(result.sessions?.length, 1);
    assert.equal(result.sessions?.[0].sessionId, "session_a");
    assert.deepEqual(result.sessions?.[0].segments[0].messages.map((msg) => msg.content), ["想学几何节点", "可以先学实例化。"]);
    assert.equal(Object.prototype.hasOwnProperty.call(result.sessions?.[0].segments[0].messages[1], "usage"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(result.sessions?.[0].segments[0].messages[1], "reasoning_content"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(result.sessions?.[0].segments[0].messages[1], "model"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(result.sessions?.[0].segments[0].messages[1], "finish_reason"), false);
  } finally {
    cleanupUser(userId);
  }
});

test("get_topic_context 未找到 topic 时返回 found false", async () => {
  const userId = testUserId("missing");
  try {
    pushTopic(userId, "session_a", "已有话题", "单测", "已有摘要", "yes");

    const result = await toolRegistry.execute("get_topic_context", { topic: "不存在" }, userId) as TopicContextResult;

    assert.deepEqual(result, { found: false, topic: "不存在", candidates: [] });
  } finally {
    cleanupUser(userId);
  }
});

test("get_topic_context 关键词命中多个话题时仅返回候选，包含 persist=no", async () => {
  const userId = testUserId("candidates");
  try {
    pushTopic(userId, "session_a", "一木记账 — 账单存储", "单测", "同步到电脑", "no");
    pushTopic(userId, "session_b", "一木记账 — 自动化抓取", "单测", "网页版接口", "yes");
    pushTopic(userId, "session_c", "预算管理", "一木记账相关讨论", "其他摘要", "yes");
    set("session_a", { role: "user", content: "历史内容", topic: "一木记账 — 账单存储" }, mainDir(userId, "session_a"));

    const result = await toolRegistry.execute("get_topic_context", { topic: "一木记账" }, userId) as TopicContextResult;

    assert.equal(result.found, false);
    assert.equal(result.topic, "一木记账");
    assert.deepEqual(result.candidates?.map((item) => [item.topic, item.persist]), [
      ["一木记账 — 自动化抓取", "yes"],
      ["一木记账 — 账单存储", "no"],
      ["预算管理", "yes"],
    ]);
    assert.equal("sessions" in result, false);

    const exact = await toolRegistry.execute("get_topic_context", { topic: "一木记账 — 账单存储" }, userId) as TopicContextResult;
    assert.equal(exact.found, true);
    assert.equal(exact.candidates, undefined);
    assert.deepEqual(exact.sessions?.[0].segments[0].messages.map((message) => message.content), ["历史内容"]);
  } finally {
    cleanupUser(userId);
  }
});

test("get_topic_context 候选最多返回 5 条且名称匹配优先于摘要", async () => {
  const userId = testUserId("candidate_limit");
  try {
    pushTopic(userId, "session_a", "其他话题", "单测", "记账相关", "yes");
    for (let index = 0; index < 6; index++) {
      pushTopic(userId, "session_a", `记账话题${index}`, "单测", "摘要", "no");
    }

    const result = await toolRegistry.execute("get_topic_context", { topic: "记账" }, userId) as TopicContextResult;

    assert.equal(result.candidates?.length, 5);
    assert.deepEqual(result.candidates?.map((item) => item.topic), [
      "记账话题5", "记账话题4", "记账话题3", "记账话题2", "记账话题1",
    ]);
  } finally {
    cleanupUser(userId);
  }
});

test("get_topic_context 忽略 deleted 消息并支持 assistant 命中回溯同轮 user", async () => {
  const userId = testUserId("assistant_match");
  try {
    pushTopic(userId, "session_a", "项目复盘", "单测", "复盘摘要", "yes");
    set("session_a", { role: "user", content: "这轮用户没有 topic", message_id: "u-1" }, mainDir(userId, "session_a"));
    set("session_a", { role: "assistant", content: "但助手归入项目复盘", message_id: "a-1", topic: "项目复盘" }, mainDir(userId, "session_a"));
    set("session_a", { role: "assistant", content: "已删除内容", message_id: "a-del", topic: "项目复盘", deleted: true }, mainDir(userId, "session_a"));

    const result = await toolRegistry.execute("get_topic_context", { topic: "项目复盘" }, userId) as TopicContextResult;

    assert.deepEqual(result.sessions?.[0].segments[0].messages.map((msg) => msg.content), ["这轮用户没有 topic", "但助手归入项目复盘"]);
  } finally {
    cleanupUser(userId);
  }
});

test("get_topic_context 限制 maxSessions 和 maxSegments", async () => {
  const userId = testUserId("limits");
  const originalSessions = config.agent.topicContextMaxSessions;
  const originalSegments = config.agent.topicContextMaxSegments;
  try {
    config.agent.topicContextMaxSessions = 2;
    config.agent.topicContextMaxSegments = 2;
    pushTopic(userId, "session_a", "长期项目", "单测", "A", "yes");
    pushTopic(userId, "session_b", "长期项目", "单测", "B", "yes");
    pushTopic(userId, "session_c", "长期项目", "单测", "C", "yes");

    for (const sessionId of ["session_a", "session_b", "session_c"]) {
      set(sessionId, { role: "user", content: `${sessionId} 用户`, message_id: `${sessionId}-u`, topic: "长期项目" }, mainDir(userId, sessionId));
      set(sessionId, { role: "assistant", content: `${sessionId} 助手`, message_id: `${sessionId}-a`, topic: "长期项目" }, mainDir(userId, sessionId));
    }

    const result = await toolRegistry.execute("get_topic_context", { topic: "长期项目" }, userId) as TopicContextResult;

    assert.deepEqual(result.sessions?.map((session) => session.sessionId), ["session_b", "session_c"]);
    assert.equal(result.sessions?.flatMap((session) => session.segments).length, 2);
  } finally {
    config.agent.topicContextMaxSessions = originalSessions;
    config.agent.topicContextMaxSegments = originalSegments;
    cleanupUser(userId);
  }
});

test("get_topic_context 的 maxSessions 为 0 时不读取任何 session", async () => {
  const userId = testUserId("zero_sessions");
  try {
    pushTopic(userId, "session_a", "零窗口话题", "单测", "摘要", "yes");
    set("session_a", { role: "user", content: "不应返回", message_id: "u-zero", topic: "零窗口话题" }, mainDir(userId, "session_a"));

    const result = await toolRegistry.execute("get_topic_context", {
      topic: "零窗口话题",
      maxSessions: 0,
    }, userId) as TopicContextResult;

    assert.equal(result.found, true);
    assert.deepEqual(result.sessions, []);
  } finally {
    cleanupUser(userId);
  }
});
