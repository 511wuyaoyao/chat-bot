/**
 * 测试 topic queue 按用户全局持久化，而不是依附单个 main session。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { config } from "../src/config/output";
import {
  clearTopicQueueCacheForTest,
  countTopicDialogue,
  getAllTopics,
  pushTopic,
  topicQueueText,
} from "../src/agent/attention/topic_queue";

test("同一对话轮次只计数一次，跨会话分别计数", () => {
  const userId = testUserId("dialogue_count");
  try {
    pushTopic(userId, "session_a", "技术美术", "单测", "摘要", "yes");
    assert.equal(countTopicDialogue(userId, "session_a", "技术美术", "message_1"), true);
    assert.equal(countTopicDialogue(userId, "session_a", "技术美术", "message_1"), false);
    assert.equal(countTopicDialogue(userId, "session_b", "技术美术", "message_1"), true);
    assert.equal(getAllTopics(userId, "session_b")[0].dialogueCount, 2);
  } finally {
    cleanupUser(userId);
  }
});

const DATA_ROOT = path.resolve(process.cwd(), "data");

function testUserId(name: string): string {
  return `topic_queue_test_${name}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function cleanupUser(userId: string): void {
  clearTopicQueueCacheForTest();
  fs.rmSync(path.join(DATA_ROOT, userId), { recursive: true, force: true });
}

test("同一用户不同 session 共享同一个 topic queue", () => {
  const userId = testUserId("shared");
  try {
    assert.equal(pushTopic(userId, "session_a", "技术美术", "单测", "学习几何节点", "yes"), true);

    const topics = getAllTopics(userId, "session_b");
    assert.equal(topics.length, 1);
    assert.equal(topics[0].topic, "技术美术");
  } finally {
    cleanupUser(userId);
  }
});

test("不同用户的 topic queue 相互隔离", () => {
  const userA = testUserId("user_a");
  const userB = testUserId("user_b");
  try {
    pushTopic(userA, "session_a", "电影制片", "单测", "剪辑计划", "yes");
    pushTopic(userB, "session_a", "大模型", "单测", "Agent 架构", "yes");

    assert.deepEqual(getAllTopics(userA, "session_other").map((item) => item.topic), ["电影制片"]);
    assert.deepEqual(getAllTopics(userB, "session_other").map((item) => item.topic), ["大模型"]);
  } finally {
    cleanupUser(userA);
    cleanupUser(userB);
  }
});

test("topicQueueText 读取用户级全局 topic queue", () => {
  const userId = testUserId("text");
  try {
    pushTopic(userId, "session_a", "长期项目", "单测", "跨会话追踪", "ask", 123);

    const text = topicQueueText(userId, "session_b");
    assert.match(text, /当前追踪话题/);
    assert.match(text, /长期项目/);
    assert.match(text, /跨会话追踪/);
  } finally {
    cleanupUser(userId);
  }
});

test("topic queue 持久化保留所有 topic，不再裁剪到 50 条", () => {
  const userId = testUserId("keep_all");
  try {
    for (let i = 1; i <= 60; i++) {
      pushTopic(userId, "session_a", `topic-${i}`, "单测", `summary-${i}`, "yes");
    }

    const topics = getAllTopics(userId, "session_b");
    const raw = JSON.parse(fs.readFileSync(path.join(DATA_ROOT, userId, "topic-queue.json"), "utf-8"));

    assert.equal(topics.length, 60);
    assert.equal(raw.length, 60);
    assert.equal(topics[0].topic, "topic-1");
    assert.equal(topics[59].topic, "topic-60");
  } finally {
    cleanupUser(userId);
  }
});

test("重复 push 同名 topic 更新原条目且不移动顺序", () => {
  const userId = testUserId("update_in_place");
  try {
    pushTopic(userId, "session_a", "A", "旧来源", "旧摘要", "yes");
    pushTopic(userId, "session_a", "B", "单测", "B 摘要", "yes");

    assert.equal(pushTopic(userId, "session_b", "A", "新来源", "新摘要", "ask", 321), false);

    const topics = getAllTopics(userId, "session_c");
    assert.deepEqual(topics.map((item) => item.topic), ["A", "B"]);
    assert.equal(topics[0].source, "新来源");
    assert.equal(topics[0].summary, "新摘要");
    assert.equal(topics[0].persist, "ask");
    assert.equal(topics[0].askMessageId, 321);
  } finally {
    cleanupUser(userId);
  }
});

test("topic 条目维护出现过的 main session 索引", () => {
  const userId = testUserId("session_index");
  try {
    assert.equal(pushTopic(userId, "session_a", "长期项目", "单测", "第一次", "yes"), true);
    assert.equal(pushTopic(userId, "session_b", "长期项目", "单测", "第二次", "ask"), false);
    assert.equal(pushTopic(userId, "session_a", "长期项目", "单测", "第三次", "yes"), false);
    assert.equal(pushTopic(userId, "", "长期项目", "单测", "第四次", "yes"), false);

    const topics = getAllTopics(userId, "session_c");
    assert.deepEqual(topics[0].sessionIds, ["session_a", "session_b"]);
    assert.equal(topics[0].summary, "第四次");
  } finally {
    cleanupUser(userId);
  }
});

test("旧格式 topic 条目更新时补齐 main session 索引", () => {
  const userId = testUserId("legacy_session_index");
  try {
    const dir = path.join(DATA_ROOT, userId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "topic-queue.json"), JSON.stringify([
      {
        topic: "旧话题",
        source: "legacy",
        summary: "旧摘要",
        createdAt: "2026-08-09 00:00:00",
        persist: "yes",
      },
    ], null, 2), "utf-8");
    clearTopicQueueCacheForTest();

    assert.equal(pushTopic(userId, "session_legacy", "旧话题", "单测", "新摘要", "yes"), false);

    const topics = getAllTopics(userId, "session_other");
    assert.deepEqual(topics[0].sessionIds, ["session_legacy"]);
    assert.equal(topics[0].createdAt, "2026-08-09 00:00:00");
  } finally {
    cleanupUser(userId);
  }
});

test("topicQueueText 完整注入最新配置数量，再注入更早 topic 标题", () => {
  const userId = testUserId("window");
  const originalFull = config.agent.topicAttentionFullCount;
  const originalTitle = config.agent.topicAttentionTitleCount;
  try {
    config.agent.topicAttentionFullCount = 2;
    config.agent.topicAttentionTitleCount = 3;

    for (let i = 1; i <= 7; i++) {
      pushTopic(userId, "session_a", `active-${i}`, `source-${i}`, `summary-${i}`, i % 2 === 0 ? "ask" : "yes");
    }
    pushTopic(userId, "session_a", "inactive", "source-no", "summary-no", "no");

    const text = topicQueueText(userId, "session_b");

    assert.doesNotMatch(text, /active-1/);
    assert.doesNotMatch(text, /active-2/);
    assert.match(text, /active-3/);
    assert.match(text, /active-4/);
    assert.match(text, /active-5/);
    assert.doesNotMatch(text, /source-3/);
    assert.doesNotMatch(text, /summary-4/);
    assert.doesNotMatch(text, /source-5/);
    assert.match(text, /active-6/);
    assert.match(text, /summary-6/);
    assert.match(text, /source-7/);
    assert.match(text, /summary-7/);
    assert.doesNotMatch(text, /inactive/);
    assert.doesNotMatch(text, /summary-no/);
  } finally {
    config.agent.topicAttentionFullCount = originalFull;
    config.agent.topicAttentionTitleCount = originalTitle;
    cleanupUser(userId);
  }
});
