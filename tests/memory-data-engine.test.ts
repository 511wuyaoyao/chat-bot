/**
 * 验证长期记忆文档的初始化、分区读写和用户路径隔离。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ensureMemoryDocument, readMemorySections, readMemorySnapshot, writeMemorySections } from "../src/tools/memory_tools/memory_data_engine/output";
import "../src/tools/memory_tools/register-memory-tools";
import { toolRegistry } from "../src/agent/tool-registry";
import { buildMemorySystemContent } from "../src/prompt/memory";

test("按用户保存固定分区的 memory.md", () => {
  const originalCwd = process.cwd();
  const root = fs.mkdtempSync(path.join(originalCwd, "memory-engine-"));
  try {
    process.chdir(root);
    const file = ensureMemoryDocument("101");
    assert.equal(file, path.join(root, "data", "101", "memory", "memory.md"));
    assert.equal(fs.readFileSync(file, "utf8"), "# 用户偏好\n\n# 长期事实\n");
    writeMemorySections("101", { userPreferences: "偏好简短回答", longTermFacts: "从事美术工作" });
    assert.deepEqual(readMemorySections("101"), {
      userPreferences: "偏好简短回答",
      longTermFacts: "从事美术工作",
    });
    assert.equal(fs.existsSync(path.join(root, "data", "other", "memory", "memory.md")), false);
    assert.throws(() => ensureMemoryDocument("../other"), /Invalid memory userId/);
    assert.throws(() => writeMemorySections("101", { userPreferences: "# 额外分区", longTermFacts: "" }), /top-level headings/);
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("长期记忆工具拒绝过期版本且保留已提交内容", async () => {
  const originalCwd = process.cwd();
  const root = fs.mkdtempSync(path.join(originalCwd, "memory-tool-"));
  try {
    process.chdir(root);
    const initial = readMemorySnapshot("101");
    assert.equal(toolRegistry.has("get_memory"), false);
    assert.match(buildMemorySystemContent(initial, true), new RegExp(initial.revision));
    const first = await toolRegistry.execute("update_memory", {
      revision: initial.revision,
      userPreferences: "偏好简短回答",
      longTermFacts: "从事美术工作",
    }, "101") as { success: boolean };
    assert.equal(first.success, true);
    const stale = await toolRegistry.execute("update_memory", {
      revision: initial.revision,
      userPreferences: "偏好详细回答",
      longTermFacts: "",
    }, "101") as { success: boolean };
    assert.equal(stale.success, false);
    assert.deepEqual(readMemorySections("101"), {
      userPreferences: "偏好简短回答",
      longTermFacts: "从事美术工作",
    });
    assert.match(buildMemorySystemContent(readMemorySnapshot("101"), false), /偏好简短回答/);
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
