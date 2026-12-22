/**
 * 测试 Config 页字段中文描述完整性。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { getDebugConfigState } from "../src/debug-panel/output";

test("Config 页 topic context 字段都有中文描述", () => {
  const state = getDebugConfigState();
  const targetKeys = new Set([
    "AGENT_TOPIC_CONTEXT_MAX_SESSIONS",
    "AGENT_TOPIC_CONTEXT_MAX_SEGMENTS",
  ]);
  const targetFields = state.fields.filter((field) => targetKeys.has(field.key));

  assert.equal(targetFields.length, 2);
  for (const field of targetFields) {
    assert.match(field.description, /[\u4e00-\u9fff]/);
  }
});

test("Config 页上下文压缩阈值字段归入 Agent 分组的压缩子栏并有中文描述", () => {
  const state = getDebugConfigState();
  const targetKeys = [
    "AGENT_MAIN_COMPACTION_LAYER1_THRESHOLD",
    "AGENT_MAIN_COMPACTION_LAYER2_THRESHOLD",
    "AGENT_MAIN_COMPACTION_LAYER3_THRESHOLD",
    "AGENT_TOPIC_COMPACTION_LAYER1_THRESHOLD",
    "AGENT_TOPIC_COMPACTION_LAYER2_THRESHOLD",
    "AGENT_TOPIC_COMPACTION_LAYER3_THRESHOLD",
    "AGENT_TOPIC_COMPACTION_LAYER4_THRESHOLD",
  ];

  for (const key of targetKeys) {
    const field = state.fields.find((item) => item.key === key);
    assert.ok(field, `missing ${key}`);
    assert.equal(field.group, "agent", key);
    assert.equal(field.section, "agentCompaction", key);
    assert.match(field.description, /[\u4e00-\u9fff]/, key);
  }
});
