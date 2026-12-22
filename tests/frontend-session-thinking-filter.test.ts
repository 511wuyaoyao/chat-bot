/**
 * 测试前端 session thinking 消息过滤规则。
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  sessionThinkingContent,
  shouldShowMessageInSession,
  shouldShowThinkingInSession,
  visibleSessionMessages,
} from "../src/debug-panel/frontend/utils/output";

test("hideThinking 不隐藏带 thinking 内容的 session 消息本体", () => {
  assert.equal(
    shouldShowMessageInSession(
      { role: "assistant", content: "answer", thinking: "内部推理" },
      { hideSource: true, hideTools: true, hideDeleted: false, topicOnly: false, hideThinking: true }
    ),
    true
  );
});

test("hideThinking 隐藏带 thinking 内容的 session thinking 块", () => {
  assert.equal(
    shouldShowThinkingInSession(
      { role: "assistant", content: "answer", thinking: "内部推理" },
      { hideSource: true, hideTools: true, hideDeleted: false, topicOnly: false, hideThinking: true }
    ),
    false
  );
});

test("session thinking 兼容持久化的 reasoning_content 字段", () => {
  assert.equal(
    sessionThinkingContent({ role: "assistant", content: "answer", reasoning_content: "真实持久化推理" }),
    "真实持久化推理"
  );
});

test("session thinking 兼容 reason 字段", () => {
  assert.equal(
    sessionThinkingContent({ role: "assistant", content: "answer", reason: "模型原因" }),
    "模型原因"
  );
});

test("hideThinking 不隐藏空 thinking 字段的 session 消息", () => {
  assert.equal(
    shouldShowMessageInSession(
      { role: "assistant", content: "answer", thinking: "" },
      { hideSource: true, hideTools: true, hideDeleted: false, topicOnly: false, hideThinking: true }
    ),
    true
  );
});

test("Hide compressed 隐藏逐条压缩消息，保留 checkpoint 摘要与普通消息", () => {
  const filters = { hideSource: true, hideTools: false, hideDeleted: true, topicOnly: false };
  assert.equal(shouldShowMessageInSession({ role: "assistant", deleted: true, compactionLayer: 3 }, filters), false);
  assert.equal(shouldShowMessageInSession({ role: "assistant", compactionLayer: 3 }, filters), false);
  assert.equal(shouldShowMessageInSession({ role: "assistant", compactionLayer: "checkpoint" }, filters), true);
  assert.equal(shouldShowMessageInSession({ role: "assistant", content: "普通消息" }, filters), true);
});

test("Topic 开启后只保留带非空 topic 的消息，并叠加压缩过滤", () => {
  const filters = { hideSource: true, hideTools: false, hideDeleted: false, topicOnly: true };
  assert.equal(shouldShowMessageInSession({ role: "user", content: "无话题" }, filters), false);
  assert.equal(shouldShowMessageInSession({ role: "user", topic: "  " }, filters), false);
  assert.equal(shouldShowMessageInSession({ role: "user", topic: "一木记账" }, filters), true);
  assert.equal(shouldShowMessageInSession({ role: "assistant", topic: "一木记账", compactionLayer: 3 }, { ...filters, hideDeleted: true }), false);
});

test("Hide compressed 以最近 checkpoint 为边界隐藏此前未删除的消息", () => {
  const messages = [
    { role: "user", content: "旧消息", topic: "旧话题" },
    { role: "assistant", content: "第一次摘要", compactionLayer: "checkpoint" as const },
    { role: "user", content: "中间消息", topic: "中间话题" },
    { role: "assistant", content: "第二次摘要", compactionLayer: "checkpoint" as const },
    { role: "user", content: "当前消息", topic: "当前话题" },
    { role: "assistant", content: "当前回复" },
  ];
  const filters = { hideSource: true, hideTools: false, hideDeleted: true, topicOnly: false };

  assert.deepEqual(visibleSessionMessages(messages, filters).map((message) => message.content), ["第二次摘要", "当前消息", "当前回复"]);
  assert.deepEqual(visibleSessionMessages(messages, { ...filters, topicOnly: true }).map((message) => message.content), ["当前消息"]);
  assert.equal(visibleSessionMessages(messages, { ...filters, hideDeleted: false }).length, messages.length);
});
