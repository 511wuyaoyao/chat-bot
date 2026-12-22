/**
 * 测试 main context 消息 topic 元数据的落盘与过滤行为。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { get } from "../src/agent/session/get";
import {
  getCache,
  set,
  updateLatestAssistantMessageId,
  updateMessageTopicByMessageIds,
  updateMessageTopicByRound,
} from "../src/agent/session/set";

function tempContextDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-session-topic-"));
}

test("按 message_id 给 user 和 assistant 消息覆盖写入 topic", () => {
  const baseDir = tempContextDir();
  const sessionId = "user1_session1";

  set(sessionId, { role: "user", content: "想学几何节点", message_id: "u-1" }, baseDir);
  set(sessionId, { role: "assistant", content: "可以从实例化开始。" }, baseDir);

  assert.equal(updateLatestAssistantMessageId(sessionId, "a-1", baseDir), true);
  assert.equal(updateMessageTopicByMessageIds(sessionId, ["u-1", "a-1"], "Blender 几何节点", baseDir), 2);

  const messages = getCache(sessionId, baseDir);
  assert.equal(messages[0].topic, "Blender 几何节点");
  assert.equal(messages[1].message_id, "a-1");
  assert.equal(messages[1].topic, "Blender 几何节点");
});

test("按轮次写入 topic 时覆盖工具调用与工具结果消息", () => {
  const baseDir = tempContextDir();
  const sessionId = "user3_session1";

  set(sessionId, { role: "user", content: "帮我查一下", message_id: "u-3" }, baseDir);
  set(sessionId, {
    role: "assistant",
    content: null,
    tool_calls: [{ id: "call-1", type: "function", function: { name: "get_tree", arguments: "{}" } }],
  }, baseDir);
  set(sessionId, { role: "tool", tool_call_id: "call-1", content: "{\"ok\":true}" }, baseDir);
  set(sessionId, { role: "assistant", content: "查到了" }, baseDir);

  assert.equal(updateLatestAssistantMessageId(sessionId, "a-3", baseDir), true);
  assert.equal(
    updateMessageTopicByRound(
      sessionId,
      { userMessageId: "u-3", assistantMessageId: "a-3" },
      "知识库整理",
      baseDir
    ),
    4
  );

  const messages = getCache(sessionId, baseDir);
  assert.deepEqual(messages.map((msg) => msg.role), ["user", "assistant", "tool", "assistant"]);
  assert.deepEqual(messages.map((msg) => msg.topic), [
    "知识库整理",
    "知识库整理",
    "知识库整理",
    "知识库整理",
  ]);
});

test("按轮次写入 topic 不会越过下一轮用户消息", () => {
  const baseDir = tempContextDir();
  const sessionId = "user4_session1";

  set(sessionId, { role: "user", content: "第一轮", message_id: "u-4" }, baseDir);
  set(sessionId, {
    role: "assistant",
    content: null,
    tool_calls: [{ id: "call-4", type: "function", function: { name: "get_entry", arguments: "{}" } }],
  }, baseDir);
  set(sessionId, { role: "tool", tool_call_id: "call-4", content: "{}" }, baseDir);
  set(sessionId, { role: "assistant", content: "第一轮回", message_id: "a-4" }, baseDir);
  set(sessionId, { role: "user", content: "第二轮", message_id: "u-5" }, baseDir);
  set(sessionId, { role: "assistant", content: "第二轮回", message_id: "a-5" }, baseDir);

  assert.equal(
    updateMessageTopicByRound(sessionId, { userMessageId: "u-4", assistantMessageId: "a-4" }, "话题A", baseDir),
    4
  );
  assert.equal(
    updateMessageTopicByRound(sessionId, { userMessageId: "u-5", assistantMessageId: "a-5" }, "话题B", baseDir),
    2
  );

  const messages = getCache(sessionId, baseDir);
  assert.deepEqual(messages.map((msg) => msg.topic), ["话题A", "话题A", "话题A", "话题A", "话题B", "话题B"]);
});

test("assistantMessageId 缺失时退化为标注到本轮结束", () => {
  const baseDir = tempContextDir();
  const sessionId = "user5_session1";

  set(sessionId, { role: "user", content: "记一下", message_id: "u-6" }, baseDir);
  set(sessionId, {
    role: "assistant",
    content: null,
    tool_calls: [{ id: "call-6", type: "function", function: { name: "add_entry", arguments: "{}" } }],
  }, baseDir);
  set(sessionId, { role: "tool", tool_call_id: "call-6", content: "{\"success\":true}" }, baseDir);
  set(sessionId, { role: "assistant", content: "已记录" }, baseDir);

  assert.equal(updateMessageTopicByRound(sessionId, { userMessageId: "u-6" }, "记录偏好", baseDir), 4);

  const messages = getCache(sessionId, baseDir);
  assert.deepEqual(messages.map((msg) => msg.topic), ["记录偏好", "记录偏好", "记录偏好", "记录偏好"]);
});

test("get 构建模型上下文时过滤 message_id 和 topic 元数据", () => {
  const baseDir = tempContextDir();
  const sessionId = "user2_session1";

  set(sessionId, {
    role: "user",
    content: "继续这个话题",
    message_id: "u-2",
    topic: "长期项目",
  }, baseDir);

  const apiMessages = get(sessionId, "user2", { baseDir });
  const userMessage = apiMessages.find((msg) => msg.role === "user");

  assert.equal(userMessage?.content, "继续这个话题");
  assert.equal(Object.prototype.hasOwnProperty.call(userMessage, "message_id"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(userMessage, "topic"), false);
});
