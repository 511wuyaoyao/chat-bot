/**
 * 测试历史上下文窗口上限配置已从前后端删除。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const CHECKED_FILES = [
  "env/.env.agent.example",
  "src/config/agent.ts",
  "src/frontend/config-manager.ts",
  "src/frontend/react/views/config/README.md",
  "src/agent/session/get.ts",
];

test("历史上下文窗口上限配置不再存在", () => {
  for (const file of CHECKED_FILES) {
    const source = fs.readFileSync(path.resolve(process.cwd(), file), "utf-8");
    assert.equal(source.includes("AGENT_CONTEXT_MAX_MESSAGES"), false, file);
    assert.equal(source.includes("contextMaxMessages"), false, file);
    assert.equal(source.includes("AGENT_CONTEXT_MAX_CHARS"), false, file);
    assert.equal(source.includes("contextMaxChars"), false, file);
    assert.equal(source.includes("windowHistory"), false, file);
  }
});
