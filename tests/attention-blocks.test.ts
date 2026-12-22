/**
 * attention 数据块开关测试。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { buildAttention } from "../src/agent/attention/index";
import { config } from "../src/config/output";

const ALL_OFF = { tree: false, time: false, topics: false, groupChat: false };
const TEST_USER = "attention-blocks-no-such-user";

function withBlocks<T>(blocks: Partial<typeof config.agent.attentionBlocks>, run: () => T): T {
  const original = { ...config.agent.attentionBlocks };
  Object.assign(config.agent.attentionBlocks, blocks);
  try {
    return run();
  } finally {
    Object.assign(config.agent.attentionBlocks, original);
  }
}

test("全部数据块关闭时 attention 为空", () => {
  const text = withBlocks(ALL_OFF, () => buildAttention(TEST_USER, "session-1"));

  assert.equal(text, "");
});

test("只开时间块时只注入当前时间", () => {
  const text = withBlocks({ ...ALL_OFF, time: true }, () => buildAttention(TEST_USER, "session-1"));

  assert.match(text, /^当前时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}，星期[日一二三四五六]$/);
});

test("群聊块开关控制群聊上下文注入", () => {
  const runtimeContext = {
    platformMessage: { messageType: "group" as const, groupId: "group-1", userId: "user-1" },
  };

  const off = withBlocks(ALL_OFF, () => buildAttention(TEST_USER, undefined, runtimeContext));
  assert.equal(off, "");

  const on = withBlocks({ ...ALL_OFF, groupChat: true }, () =>
    buildAttention(TEST_USER, undefined, runtimeContext)
  );
  assert.match(on, /当前消息来自群聊。/);
});

test("目录树块关闭时不依赖知识库目录", () => {
  const text = withBlocks({ ...ALL_OFF, tree: true }, () => buildAttention(TEST_USER, undefined));

  assert.equal(text, "");
});
