/**
 * 测试上下文压缩管理的逻辑删除策略。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { config } from "../src/config/output";
import {
  maybeCompactContext,
  clearContextCompactionCooldownForTest,
  clearCheckpointCompactionForTest,
  scheduleCheckpointCompaction,
  setCheckpointModelRunnerForTest,
} from "../src/agent/session/context-manager";
import { get } from "../src/agent/session/get";
import { getCache, mutateContext } from "../src/agent/session/set";
import type { StoredMessage } from "../src/agent/session/utils/types";

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-context-"));
}

function writeContext(baseDir: string, messages: StoredMessage[]): void {
  fs.mkdirSync(baseDir, { recursive: true });
  fs.writeFileSync(path.join(baseDir, "context.json"), JSON.stringify(messages, null, 2), "utf-8");
}

function loadContext(sessionId: string, baseDir: string): StoredMessage[] {
  return getCache(sessionId, baseDir);
}

function usage(promptTokens: number): unknown {
  return { prompt_tokens: promptTokens };
}

test("main 第一层逻辑删除工具调用痕迹并保留最终回复", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_main_l1";
  writeContext(baseDir, [
    { role: "user", content: "查一下" },
    { role: "assistant", content: null, tool_calls: [{ id: "call_1", function: { name: "get_tree", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call_1", content: "{}" },
    { role: "assistant", content: "查到了" },
  ]);

  const result = maybeCompactContext({ sessionId, actor: "main-agent", usage: usage(8000), baseDir });
  const messages = loadContext(sessionId, baseDir);

  assert.equal(result.reason, "compacted");
  assert.equal(result.changed, 2);
  assert.equal(messages[1].deleted, true);
  assert.equal(messages[1].deletedReason, "main_tool_trace");
  assert.equal(messages[2].deleted, true);
  assert.equal(messages[3].deleted, undefined);
});

test("main 第二层删除无 topic 普通消息并保护最近 6 条", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_main_l2";
  const messages: StoredMessage[] = [];
  for (let i = 0; i < 8; i++) {
    messages.push({ role: "user", content: `u${i}`, topic: i === 0 ? "t0" : undefined });
  }
  writeContext(baseDir, messages);

  const result = maybeCompactContext({ sessionId, actor: "main-agent", usage: usage(16000), baseDir });
  const updated = loadContext(sessionId, baseDir);

  assert.equal(result.reason, "compacted");
  assert.equal(updated[0].deleted, undefined);
  assert.equal(updated[1].deleted, true);
  assert.equal(updated[1].deletedReason, "main_no_topic");
  for (let i = 2; i < 8; i++) {
    assert.equal(updated[i].deleted, undefined);
  }
});

test("topic 第一层删除 user 消息", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_topic_l1";
  writeContext(baseDir, [
    { role: "user", content: "【当前模式：被动分析】" },
    { role: "assistant", content: "无需记录" },
  ]);

  const result = maybeCompactContext({ sessionId, actor: "topic-agent", usage: usage(4000), baseDir });
  const messages = loadContext(sessionId, baseDir);

  assert.equal(result.reason, "compacted");
  assert.equal(messages[0].deleted, true);
  assert.equal(messages[0].deletedReason, "topic_user");
  assert.equal(messages[1].deleted, undefined);
});

test("topic 第二层删除工具调用痕迹", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_topic_l2";
  writeContext(baseDir, [
    { role: "user", content: "分析" },
    { role: "assistant", content: null, tool_calls: [{ id: "call_1", function: { name: "push_topic", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call_1", content: "{\"added\":true}" },
    { role: "assistant", content: "已判断", compactionHints: { topicWritten: true } },
  ]);

  const first = maybeCompactContext({ sessionId, actor: "topic-agent", usage: usage(8000), baseDir });
  const second = maybeCompactContext({ sessionId, actor: "topic-agent", usage: usage(8000), baseDir });
  const messages = loadContext(sessionId, baseDir);

  assert.equal(first.reason, "compacted");
  assert.equal(second.reason, "compacted");
  assert.equal(messages[0].deletedReason, "topic_user");
  assert.equal(messages[1].deletedReason, "topic_tool_trace");
  assert.equal(messages[2].deletedReason, "topic_tool_trace");
  assert.equal(messages[3].deleted, undefined);
});

test("topic 第三层删除无沉淀助手回复并保护最近 6 条", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_topic_l3";
  const messages: StoredMessage[] = [];
  for (let i = 0; i < 8; i++) {
    messages.push({
      role: "assistant",
      content: `a${i}`,
      compactionHints: i === 0 ? { topicWritten: true } : undefined,
    });
  }
  writeContext(baseDir, messages);

  const result = maybeCompactContext({ sessionId, actor: "topic-agent", usage: usage(12000), baseDir });
  const updated = loadContext(sessionId, baseDir);

  assert.equal(result.reason, "compacted");
  assert.equal(updated[0].deleted, undefined);
  assert.equal(updated[1].deleted, true);
  assert.equal(updated[1].deletedReason, "topic_no_persist");
  for (let i = 2; i < 8; i++) {
    assert.equal(updated[i].deleted, undefined);
  }
});

test("15 分钟内存冷却未到时不重复压缩同一层", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_cooldown";
  writeContext(baseDir, [
    { role: "user", content: "u0" },
    { role: "assistant", content: null, tool_calls: [{ id: "call_1", function: { name: "x", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call_1", content: "{}" },
    { role: "assistant", content: null, tool_calls: [{ id: "call_2", function: { name: "x", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call_2", content: "{}" },
  ]);

  const first = maybeCompactContext({ sessionId, actor: "main-agent", usage: usage(8000), baseDir });
  const second = maybeCompactContext({ sessionId, actor: "main-agent", usage: usage(8000), baseDir });

  assert.equal(first.reason, "compacted");
  assert.equal(second.reason, "cooldown");
});

test("代码层压缩冷却时间从 agent 配置读取", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_cooldown_config";
  const original = { ...config.agent.contextCompaction.main };
  config.agent.contextCompaction.main = { ...original, cooldownSeconds: 0 };
  try {
    writeContext(baseDir, [
      { role: "assistant", content: null, tool_calls: [{ id: "call_1", function: { name: "x", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "call_1", content: "{}" },
    ]);
    const first = maybeCompactContext({ sessionId, actor: "main-agent", usage: usage(8000), baseDir });
    mutateContext(sessionId, (msgs) => {
      msgs.push(
        { role: "assistant", content: null, tool_calls: [{ id: "call_2", function: { name: "x", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "call_2", content: "{}" }
      );
    }, baseDir);
    const second = maybeCompactContext({ sessionId, actor: "main-agent", usage: usage(8000), baseDir });

    assert.equal(first.reason, "compacted");
    assert.equal(second.reason, "compacted");
  } finally {
    config.agent.contextCompaction.main = original;
  }
});

test("deleted 消息不进入 session/get 返回的模型上下文", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_get_deleted";
  writeContext(baseDir, [
    { role: "user", content: "保留" },
    { role: "assistant", content: "删除", deleted: true, deletedReason: "main_no_topic" },
  ]);

  const messages = get(sessionId, "u", { baseDir });

  assert.equal(messages.some((msg) => msg.content === "删除"), false);
  assert.equal(loadContext(sessionId, baseDir).length, 2);
});

test("mutateContext 返回 false 时不写盘", () => {
  const baseDir = tmpDir();
  const sessionId = "u_mutate_noop";
  writeContext(baseDir, [{ role: "user", content: "a" }]);
  const before = fs.readFileSync(path.join(baseDir, "context.json"), "utf-8");

  const changed = mutateContext(sessionId, () => false, baseDir);
  const after = fs.readFileSync(path.join(baseDir, "context.json"), "utf-8");

  assert.equal(changed, false);
  assert.equal(after, before);
});

test("main 压缩阈值从 agent 配置读取", () => {
  clearContextCompactionCooldownForTest();
  const baseDir = tmpDir();
  const sessionId = "u_main_config_threshold";
  const original = { ...config.agent.contextCompaction.main };
  config.agent.contextCompaction.main.layer1Threshold = 10_000;
  try {
    writeContext(baseDir, [
      { role: "assistant", content: null, tool_calls: [{ id: "call_1", function: { name: "get_tree", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "call_1", content: "{}" },
    ]);

    const below = maybeCompactContext({ sessionId, actor: "main-agent", usage: usage(9999), baseDir });
    const atThreshold = maybeCompactContext({ sessionId, actor: "main-agent", usage: usage(10000), baseDir });

    assert.equal(below.reason, "below_threshold");
    assert.equal(atThreshold.reason, "compacted");
  } finally {
    config.agent.contextCompaction.main = original;
  }
});

test("getCache 每次从磁盘读取最新 context", () => {
  const baseDir = tmpDir();
  const sessionId = "u_no_long_cache";
  writeContext(baseDir, [{ role: "user", content: "old" }]);

  const first = getCache(sessionId, baseDir);
  writeContext(baseDir, [{ role: "user", content: "new" }]);
  const second = getCache(sessionId, baseDir);

  assert.equal(first[0]?.content, "old");
  assert.equal(second[0]?.content, "new");
});

test("session.get 从最近 checkpoint assistant 消息开始返回上下文", () => {
  const baseDir = tmpDir();
  const sessionId = "u_get_checkpoint";
  writeContext(baseDir, [
    { role: "user", content: "旧消息" },
    { role: "assistant", content: "第一次摘要", compactionLayer: "checkpoint" },
    { role: "user", content: "中间消息" },
    { role: "assistant", content: "第二次摘要", compactionLayer: "checkpoint" },
    { role: "user", content: "最新消息" },
  ]);

  const messages = get(sessionId, "u", { baseDir });
  const contents = messages.map((msg) => msg.content);

  assert.deepEqual(contents, ["你是用户的个人助理。请根据上下文自然回复。", "第二次摘要", "最新消息"]);
});

test("checkpoint 达到阈值后等待 idle 时间再插入开始节点之后", async () => {
  clearCheckpointCompactionForTest();
  const baseDir = tmpDir();
  const sessionId = "u_checkpoint_insert";
  const original = { ...config.agent.contextCompaction.main };
  config.agent.contextCompaction.main = {
    ...original,
    checkpointThreshold: 100,
    checkpointIdleSeconds: 0.01,
    checkpointMaxChars: 1200,
  };
  try {
    writeContext(baseDir, [
      { id: "m1", timestamp: 1, role: "user", content: "第一轮" },
      { id: "m2", timestamp: 2, role: "assistant", content: "第一轮回复" },
    ]);
    setCheckpointModelRunnerForTest(async () => "checkpoint 摘要");

    const result = scheduleCheckpointCompaction({
      sessionId,
      actor: "main-agent",
      usage: usage(100),
      baseDir,
    });

    assert.equal(result.scheduled, true);
    assert.equal(loadContext(sessionId, baseDir).some((msg) => msg.compactionLayer === "checkpoint"), false);
    await new Promise((resolve) => setTimeout(resolve, 40));

    const messages = loadContext(sessionId, baseDir);
    assert.deepEqual(messages.map((msg) => msg.content), ["第一轮", "第一轮回复", "checkpoint 摘要"]);
    assert.equal(messages[2].role, "assistant");
    assert.equal(messages[2].compactionLayer, "checkpoint");
  } finally {
    config.agent.contextCompaction.main = original;
    clearCheckpointCompactionForTest();
  }
});

test("checkpoint idle 等待期间新一轮完成只刷新 pending 且不产生并发压缩", async () => {
  clearCheckpointCompactionForTest();
  const baseDir = tmpDir();
  const sessionId = "u_checkpoint_idle_refresh";
  const original = { ...config.agent.contextCompaction.main };
  config.agent.contextCompaction.main = {
    ...original,
    checkpointThreshold: 100,
    checkpointIdleSeconds: 0.05,
    checkpointMaxChars: 1200,
  };
  let calls = 0;
  try {
    writeContext(baseDir, [
      { id: "m1", timestamp: 1, role: "user", content: "第一轮" },
      { id: "m2", timestamp: 2, role: "assistant", content: "第一轮回复" },
    ]);
    setCheckpointModelRunnerForTest(async () => {
      calls++;
      return "idle 摘要";
    });

    scheduleCheckpointCompaction({ sessionId, actor: "main-agent", usage: usage(100), baseDir });
    await new Promise((resolve) => setTimeout(resolve, 20));
    mutateContext(sessionId, (msgs) => {
      msgs.push({ id: "m3", timestamp: 3, role: "assistant", content: "第二轮回复" });
    }, baseDir);
    scheduleCheckpointCompaction({ sessionId, actor: "main-agent", usage: usage(100), baseDir });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(calls, 0);
    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.equal(calls, 1);
    assert.equal(loadContext(sessionId, baseDir).filter((msg) => msg.compactionLayer === "checkpoint").length, 1);
  } finally {
    config.agent.contextCompaction.main = original;
    clearCheckpointCompactionForTest();
  }
});

test("checkpoint 压缩期间追加的新消息保留在 checkpoint 后面", async () => {
  clearCheckpointCompactionForTest();
  const baseDir = tmpDir();
  const sessionId = "u_checkpoint_concurrent";
  const original = { ...config.agent.contextCompaction.main };
  config.agent.contextCompaction.main = {
    ...original,
    checkpointThreshold: 100,
    checkpointIdleSeconds: 0,
    checkpointMaxChars: 1200,
  };
  let releaseModel!: () => void;
  const modelStarted = new Promise<void>((resolve) => {
    setCheckpointModelRunnerForTest(async () => {
      resolve();
      await new Promise<void>((release) => { releaseModel = release; });
      return "并发摘要";
    });
  });

  try {
    writeContext(baseDir, [
      { id: "m1", timestamp: 1, role: "user", content: "压缩前用户" },
      { id: "m2", timestamp: 2, role: "assistant", content: "压缩前回复" },
    ]);

    scheduleCheckpointCompaction({ sessionId, actor: "main-agent", usage: usage(100), baseDir });
    await modelStarted;
    mutateContext(sessionId, (msgs) => {
      msgs.push({ id: "m3", timestamp: 3, role: "user", content: "压缩中用户新消息" });
    }, baseDir);
    releaseModel();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const messages = loadContext(sessionId, baseDir);
    assert.deepEqual(messages.map((msg) => msg.content), [
      "压缩前用户",
      "压缩前回复",
      "并发摘要",
      "压缩中用户新消息",
    ]);
  } finally {
    config.agent.contextCompaction.main = original;
    clearCheckpointCompactionForTest();
  }
});

test("checkpoint 模型调用不携带 tools 或 tool_choice auto", async () => {
  clearCheckpointCompactionForTest();
  const baseDir = tmpDir();
  const sessionId = "u_checkpoint_no_tools";
  const original = { ...config.agent.contextCompaction.topic };
  config.agent.contextCompaction.topic = {
    ...original,
    checkpointThreshold: 100,
    checkpointIdleSeconds: 0,
    checkpointMaxChars: 20,
  };
  let request: unknown;
  try {
    writeContext(baseDir, [
      { id: "m1", timestamp: 1, role: "user", content: "分析 topic" },
      { id: "m2", timestamp: 2, role: "assistant", content: "完成", compactionHints: { topicWritten: true } },
    ]);
    setCheckpointModelRunnerForTest(async (input) => {
      request = input;
      return "这是一段超过二十个中文字的 checkpoint 摘要内容";
    });

    scheduleCheckpointCompaction({ sessionId, actor: "topic-agent", usage: usage(100), baseDir });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(Object.prototype.hasOwnProperty.call(request as object, "tools"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(request as object, "tool_choice"), false);
    const messages = loadContext(sessionId, baseDir);
    assert.equal(messages.at(-1)?.content?.length, 20);
    assert.equal(messages.at(-1)?.content?.startsWith("这是一段超过二十个中文字的"), true);
  } finally {
    config.agent.contextCompaction.topic = original;
    clearCheckpointCompactionForTest();
  }
});
