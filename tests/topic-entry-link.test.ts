/**
 * topic ↔ 知识库条目 双向关联测试（条目侧「话题」字段 + 话题侧 entries 登记）。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyTopicToEntryArgs,
  linkTopicEntryAfterWrite,
  mergeTopicIntoField,
  removeTopicFromField,
  resolveEntryWriteTopic,
  splitEntryTopics,
} from "../src/agent/attention/topic_entry_link";
import {
  clearTopicQueueStoreForTest,
  findTopicsOfEntry,
  getAllTopics,
  pushTopic,
  setTopicQueueStorageRootForTest,
} from "../src/agent/attention/topic_queue";
import { addEntry, getUserDataRoot } from "../src/tools/data_tools/output";

const TOPIC = "八仙！ — 动画电影参考素材（雨/打戏分镜/长镜头运镜）";

test("条目「话题」字段合并：去重、保序、追加在末尾", () => {
  assert.equal(mergeTopicIntoField(null, "星际探索"), "星际探索");
  assert.equal(mergeTopicIntoField("星际探索", "八仙！"), "星际探索、八仙！");
  assert.equal(mergeTopicIntoField("星际探索、八仙！", "星际探索"), "星际探索、八仙！");
  assert.deepEqual(splitEntryTopics("A、B"), ["A", "B"]);
  assert.equal(removeTopicFromField("A、B", "A"), "B");
});

test("add_entry 写入前把当前话题写入 fields.话题", () => {
  const args: Record<string, unknown> = { title: "星际探索", fields: { 状态: "想看" } };

  applyTopicToEntryArgs({ toolName: "add_entry", args, userId: uniqueUser("apply"), topic: TOPIC });

  assert.deepEqual(args.fields, { 状态: "想看", 话题: TOPIC });
});

test("update_entry 写入前与条目里已有话题合并（多对多）", () => {
  const userId = uniqueUser("merge");
  try {
    addEntry(userId, "娱乐/音乐", "音乐.md", { title: "アカトキ", 话题: "アカトキ — 音乐风格与类似曲单" });
    const args: Record<string, unknown> = { title: "アカトキ", fields: { 备注: "补一句" } };

    applyTopicToEntryArgs({ toolName: "update_entry", args, userId, topic: "音乐喜好整理" });

    assert.equal(args.fields.话题, "アカトキ — 音乐风格与类似曲单、音乐喜好整理");
    assert.equal(args.fields.备注, "补一句");
  } finally {
    cleanupUser(userId);
  }
});

test("非条目写工具不改 args", () => {
  const args: Record<string, unknown> = { title: "目录", folderPath: "娱乐" };
  applyTopicToEntryArgs({ toolName: "create_folder", args, userId: uniqueUser("skip"), topic: TOPIC });
  assert.equal("fields" in args, false);
});

test("写入归属话题：模型显式指定优先，指定的话题不存在时回退", () => {
  withTempTopicRoot((userId, sessionId) => {
    pushTopic(userId, sessionId, "话题A", "单测", "摘要", "yes");
    pushTopic(userId, sessionId, "话题B", "单测", "摘要", "yes");

    assert.equal(
      resolveEntryWriteTopic({ args: { topic: "话题A" }, userId, mainSessionId: sessionId, fallbackTopic: "话题B" }),
      "话题A"
    );
    assert.equal(
      resolveEntryWriteTopic({ args: { topic: "不存在的话题" }, userId, mainSessionId: sessionId, fallbackTopic: "话题B" }),
      "话题B"
    );
    assert.equal(
      resolveEntryWriteTopic({ args: {}, userId, mainSessionId: sessionId, fallbackTopic: "话题B" }),
      "话题B"
    );
    assert.equal(
      resolveEntryWriteTopic({ args: {}, userId, mainSessionId: sessionId }),
      undefined
    );
  });
});

test("写入成功后登记 topic → 条目，重复登记去重", () => {
  withTempTopicRoot((userId, sessionId) => {
    pushTopic(userId, sessionId, TOPIC, "单测", "摘要", "yes");
    const result = { success: true, title: "八仙！", folderPath: "娱乐/影视/电影", fileName: "电影.md" };
    const input = {
      userId,
      mainSessionId: sessionId,
      topic: TOPIC,
      toolName: "add_entry",
      args: { title: "八仙！" },
      result,
    };

    assert.equal(linkTopicEntryAfterWrite(input), true);
    assert.equal(linkTopicEntryAfterWrite(input), false);

    const topic = getAllTopics(userId, sessionId).find((item) => item.topic === TOPIC);
    assert.deepEqual(topic?.entries, [
      { folderPath: "娱乐/影视/电影", fileName: "电影.md", title: "八仙！" },
    ]);
    assert.deepEqual(
      findTopicsOfEntry(userId, sessionId, { folderPath: "娱乐/影视/电影", fileName: "电影.md", title: "八仙！" }),
      [TOPIC]
    );
  });
});

test("删除条目后从话题 entries 移除", () => {
  withTempTopicRoot((userId, sessionId) => {
    pushTopic(userId, sessionId, TOPIC, "单测", "摘要", "yes");
    const base = {
      userId,
      mainSessionId: sessionId,
      topic: TOPIC,
      args: { title: "八仙！" },
    };
    linkTopicEntryAfterWrite({
      ...base,
      toolName: "add_entry",
      result: { success: true, title: "八仙！", folderPath: "娱乐/影视/电影", fileName: "电影.md" },
    });

    assert.equal(linkTopicEntryAfterWrite({ ...base, toolName: "delete_entry", result: { success: true, title: "八仙！" } }), true);

    const topic = getAllTopics(userId, sessionId).find((item) => item.topic === TOPIC);
    assert.deepEqual(topic?.entries, []);
  });
});

test("失败结果、未知话题、无文件名时不登记", () => {
  withTempTopicRoot((userId, sessionId) => {
    pushTopic(userId, sessionId, TOPIC, "单测", "摘要", "yes");
    const base = { userId, mainSessionId: sessionId, topic: TOPIC, args: { title: "条目" } };

    assert.equal(
      linkTopicEntryAfterWrite({ ...base, toolName: "add_entry", result: { success: false, error: "写失败" } }),
      false
    );
    assert.equal(
      linkTopicEntryAfterWrite({
        ...base,
        topic: "不存在的话题",
        toolName: "add_entry",
        result: { success: true, title: "条目", folderPath: "默认", fileName: "未分类.md" },
      }),
      false
    );
    assert.equal(
      linkTopicEntryAfterWrite({ ...base, toolName: "update_entry", result: { success: true, title: "条目" } }),
      false
    );

    const topic = getAllTopics(userId, sessionId).find((item) => item.topic === TOPIC);
    assert.deepEqual(topic?.entries ?? [], []);
  });
});

function withTempTopicRoot(run: (userId: string, sessionId: string) => void): void {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-topic-entry-link-"));
  setTopicQueueStorageRootForTest(root);
  try {
    run("topic-entry-link-user", "session-1");
  } finally {
    clearTopicQueueStoreForTest();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function uniqueUser(scope: string): string {
  return `topic-entry-link-${scope}-${process.pid}-${Math.random().toString(16).slice(2)}`;
}

function cleanupUser(userId: string): void {
  fs.rmSync(getUserDataRoot(userId), { recursive: true, force: true });
}
