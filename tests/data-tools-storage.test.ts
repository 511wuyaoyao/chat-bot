/**
 * 验证 data_tools 使用独立知识库目录，并与用户运行时数据完全隔离。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  addEntry,
  findEntryField,
  getKnowledgeRoot,
  getUserDataRoot,
  resolveKnowledgePath,
  scanTree,
} from "../src/tools/data_tools/output";

const userId = `data-tools-storage-test-${process.pid}`;
const userRoot = getUserDataRoot(userId);

test.afterEach(() => {
  fs.rmSync(userRoot, { recursive: true, force: true });
});

test("知识库固定存储在用户目录的 data 子目录", () => {
  assert.equal(getKnowledgeRoot(userId), path.join(process.cwd(), "data", userId, "data"));

  addEntry(userId, "工作/测试", "条目.md", { title: "知识条目", 兴趣度: 80 });

  assert.equal(fs.existsSync(path.join(userRoot, "data", "工作", "测试", "条目.md")), true);
  assert.equal(findEntryField(userId, "知识条目", "兴趣度"), "80");
});

test("目录树不会扫描同级运行时数据", () => {
  fs.mkdirSync(path.join(userRoot, "session"), { recursive: true });
  fs.writeFileSync(path.join(userRoot, "session", "运行时.md"), "- 不应出现\n", "utf-8");
  addEntry(userId, "生活", "记录.md", { title: "可见条目" });

  const tree = scanTree(userId);
  assert.match(tree, /可见条目/);
  assert.doesNotMatch(tree, /运行时|不应出现|session/);
});

test("知识库路径拒绝目录穿越", () => {
  assert.throws(() => resolveKnowledgePath(userId, "..", "session"), /escaped root/);
});
