/**
 * 验证 Session 列表与详情的有效消息计数以最近 checkpoint 为边界。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { getDebugSessionDetail, listDebugSessions } from "../src/debug-panel/backend/session-browser";

test("Session 与 actor 计数包含最新 checkpoint 摘要，排除更早历史", () => {
  const dataRoot = path.resolve(process.cwd(), "data");
  const personDir = fs.mkdtempSync(path.join(dataRoot, "debug-session-count-test-"));
  const personId = path.basename(personDir);
  const sessionId = "session-a";
  const actorDir = path.join(personDir, "session", sessionId, "main");
  try {
    fs.mkdirSync(actorDir, { recursive: true });
    fs.writeFileSync(path.join(actorDir, "context.json"), JSON.stringify([
      { role: "user", content: "旧消息" },
      { role: "assistant", content: "第一次摘要", compactionLayer: "checkpoint" },
      { role: "user", content: "中间消息" },
      { role: "assistant", content: "已删除消息", deleted: true, compactionLayer: 3 },
      { role: "assistant", content: "第二次摘要", compactionLayer: "checkpoint" },
      { role: "user", content: "当前消息" },
      { role: "tool", content: "已删除工具", deleted: true, compactionLayer: 2 },
    ]), "utf8");

    const summary = listDebugSessions().find((session) => session.personId === personId);
    const detail = getDebugSessionDetail(personId, sessionId, "main");

    assert.equal(summary?.totalMessageCount, 7);
    assert.equal(summary?.deletedMessageCount, 2);
    assert.equal(summary?.activeMessageCount, 2);
    assert.equal(summary?.actors[0]?.activeMessageCount, 2);
    assert.equal(detail?.activeMessageCount, 2);
    assert.equal(detail?.messageCount, 7);
  } finally {
    fs.rmSync(personDir, { recursive: true, force: true });
  }
});
