/**
 * attention 按模型回复后的缓存窗口替换与持久化测试。
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shouldReplaceAttention, shouldReplaceDependentAttention } from "../src/agent/attention/index";
import { config } from "../src/config/output";
import { clearCheckpointCompactionForTest, scheduleCheckpointCompaction, setCheckpointModelRunnerForTest } from "../src/agent/session/context-manager";
import { get } from "../src/agent/session/get";
import { getCache, replaceAttention, set } from "../src/agent/session/set";

test("只在首次或模型回复后的缓存窗口超过阈值时替换 attention", () => {
  const now = 1_000_000;
  assert.equal(shouldReplaceAttention(false, now - 1000, now, 540), true);
  assert.equal(shouldReplaceAttention(true, now - 1000, now, 540), false);
  assert.equal(shouldReplaceAttention(true, now - 540_000, now, 540), false);
  assert.equal(shouldReplaceAttention(true, now - 540_001, now, 540), true);
  assert.equal(shouldReplaceAttention(true, now - 1000, now, 0), true);
  assert.equal(shouldReplaceDependentAttention(undefined, 10), true);
  assert.equal(shouldReplaceDependentAttention(10, 10), false);
  assert.equal(shouldReplaceDependentAttention(10, 11), true);
});

test("checkpoint 摘要输入排除仍有效的 attention", async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-attention-checkpoint-"));
  const sessionId = "test-attention-checkpoint";
  const original = { ...config.agent.contextCompaction.main };
  let checkpointInput = "";
  try {
    config.agent.contextCompaction.main = { ...original, checkpointThreshold: 1, checkpointIdleSeconds: 0 };
    replaceAttention(sessionId, "稳定注意力内容", baseDir);
    set(sessionId, { role: "user", content: "要压缩的对话" }, baseDir);
    set(sessionId, { role: "assistant", content: "对话回复" }, baseDir);
    setCheckpointModelRunnerForTest(async (request) => {
      checkpointInput = JSON.stringify(request.messages);
      return "对话摘要";
    });
    scheduleCheckpointCompaction({ sessionId, actor: "main-agent", usage: { prompt_tokens: 1 }, baseDir });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.match(checkpointInput, /要压缩的对话/);
    assert.doesNotMatch(checkpointInput, /稳定注意力内容/);
    assert.equal(get(sessionId, "test", { baseDir }).at(-1)?.content, "稳定注意力内容");
  } finally {
    config.agent.contextCompaction.main = original;
    clearCheckpointCompactionForTest();
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test("attention 在连续轮次与 checkpoint 后保留，替换时只让新版本进入模型", () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-attention-"));
  const sessionId = "test-attention-session";
  try {
    replaceAttention(sessionId, "旧 attention", baseDir);
    set(sessionId, { role: "user", content: "第一轮" }, baseDir);
    set(sessionId, { role: "assistant", content: "收到" }, baseDir);
    assert.deepEqual(get(sessionId, "test", { baseDir }).map((message) => message.content), [
      "你是用户的个人助理。请根据上下文自然回复。", "旧 attention", "第一轮", "收到",
    ]);

    replaceAttention(sessionId, "第二轮 attention", baseDir);
    set(sessionId, { role: "user", content: "第二轮" }, baseDir);
    assert.deepEqual(get(sessionId, "test", { baseDir }).map((message) => message.content), [
      "你是用户的个人助理。请根据上下文自然回复。", "第一轮", "收到", "第二轮 attention", "第二轮",
    ]);

    set(sessionId, { role: "assistant", content: "摘要", compactionLayer: "checkpoint" }, baseDir);
    assert.deepEqual(get(sessionId, "test", { baseDir }).map((message) => message.content), [
      "你是用户的个人助理。请根据上下文自然回复。", "摘要", "第二轮 attention",
    ]);

    replaceAttention(sessionId, "新 attention", baseDir);
    const stored = getCache(sessionId, baseDir).filter((message) => message.attention);
    assert.equal(stored.length, 3);
    assert.equal(stored[0].deleted, true);
    assert.equal(stored[0].deletedReason, "attention_replaced");
    assert.equal(stored[0].content, null);
    assert.equal(typeof stored[0].timestamp, "number");
    assert.equal(stored[1].deleted, true);
    assert.equal(stored[2].deleted, undefined);
    assert.deepEqual(get(sessionId, "test", { baseDir }).map((message) => message.content), [
      "你是用户的个人助理。请根据上下文自然回复。", "摘要", "新 attention",
    ]);

    set(sessionId, { role: "user", content: "最新一轮" }, baseDir);
    assert.deepEqual(get(sessionId, "test", { baseDir }).map((message) => message.content), [
      "你是用户的个人助理。请根据上下文自然回复。", "摘要", "新 attention", "最新一轮",
    ]);

    replaceAttention(sessionId, "", baseDir);
    assert.equal(getCache(sessionId, baseDir).filter((message) => message.attention).every((message) => message.content === null), true);
    assert.deepEqual(get(sessionId, "test", { baseDir }).map((message) => message.content), [
      "你是用户的个人助理。请根据上下文自然回复。", "摘要", "最新一轮",
    ]);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});
