/**
 * Config 页注意力字段测试。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { getDebugConfigState } from "../src/debug-panel/output";

const ATTENTION_BLOCK_KEYS = [
  "AGENT_ATTENTION_TREE_ENABLED",
  "AGENT_ATTENTION_TIME_ENABLED",
  "AGENT_ATTENTION_TOPICS_ENABLED",
  "AGENT_ATTENTION_GROUP_CHAT_ENABLED",
];

test("注意力数据块开关注册为 Agent 分组的布尔字段并带中文描述", () => {
  const state = getDebugConfigState();
  const keys = state.fields.map(item => item.key);
  assert.ok(!keys.includes("AGENT_ATTENTION_TRANSACTIONS_ENABLED"));
  assert.ok(!keys.includes("AGENT_TRANSACTION_EVENT_ATTENTION_LIMIT"));
  assert.ok(keys.includes("AGENT_TRANSACTION_EVENT_MAX_KEEP"));

  for (const key of ATTENTION_BLOCK_KEYS) {
    const field = state.fields.find((item) => item.key === key);
    assert.ok(field, `${key} 未注册到 Config 页`);
    assert.equal(field.type, "boolean");
    assert.equal(field.group, "agent");
    assert.equal(field.section, "agentAttention");
    assert.equal(field.editable, true);
    assert.match(field.description, /[一-鿿]/);
  }
});

test("注意力重新注入间隔注册为 Agent 分组的数字字段", () => {
  const state = getDebugConfigState();
  const field = state.fields.find((item) => item.key === "AGENT_ATTENTION_REINJECT_IDLE_SECONDS");

  assert.ok(field, "AGENT_ATTENTION_REINJECT_IDLE_SECONDS 未注册到 Config 页");
  assert.equal(field.type, "number");
  assert.equal(field.group, "agent");
  assert.equal(field.section, "agentAttention");
  assert.equal(field.editable, true);
  assert.equal(field.min, 0);
  assert.match(field.description, /[一-鿿]/);
});
