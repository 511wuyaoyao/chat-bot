/**
 * 测试已有 topic 的后续对话也通过 push_topic 打上 topic 元数据。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const TOPIC_AGENT_FILE = path.resolve(process.cwd(), "src/agent/agents/topic-agent/index.ts");
const TOPIC_PROMPT_FILE = path.resolve(process.cwd(), "src/prompt/topic-agent.ts");
const TOOLS_INDEX_FILE = path.resolve(process.cwd(), "src/tools/index.ts");

test("topic-agent 只选用 push_topic 并在已有 topic 时跳过持久化写入", () => {
  const source = fs.readFileSync(TOPIC_AGENT_FILE, "utf-8");

  assert.doesNotMatch(source, /"mark_topic"/);
  assert.match(source, /getAllTopics/);
  assert.match(source, /const topicExists = /);
  assert.match(source, /if \(!topicExists\) /);
  assert.match(source, /updateMessageTopicByMessageIds/);
});

test("topic prompt 要求 push_topic 的核心目的是标注当前对话 topic", () => {
  const source = fs.readFileSync(TOPIC_PROMPT_FILE, "utf-8");

  assert.match(source, /push_topic 的核心目的[\s\S]*给本轮 user\/assistant 对话标注/);
  assert.match(source, /已有 topic[\s\S]*push_topic[\s\S]*精确名称/);
  assert.doesNotMatch(source, /mark_topic/);
});

test("topic 工具入口不再注册 mark_topic", () => {
  const source = fs.readFileSync(TOOLS_INDEX_FILE, "utf-8");

  assert.doesNotMatch(source, /topic_tools\/mark-topic/);
});
