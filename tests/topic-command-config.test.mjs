/**
 * 测试 /topic 主动对话使用 topic-agent 专属运行配置。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const TOPIC_COMMAND_FILE = path.resolve(process.cwd(), "src/router/commands/topic.ts");

test("/topic 命令传递 topic-agent 专属运行配置", () => {
  const source = fs.readFileSync(TOPIC_COMMAND_FILE, "utf-8");

  assert.match(source, /maxIterations:\s*config\.topic\.maxIterations/);
  assert.match(source, /model:\s*config\.topic\.model/);
  assert.match(source, /temperature:\s*config\.topic\.temperature/);
  assert.match(source, /maxTokens:\s*config\.topic\.maxTokens/);
});
