/**
 * 测试 /codex 模式切换指令、路由分流、审计保留与 session 隔离。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { commandRegistry } from "../src/router/commands/registry";
import { get as archiveGet } from "../src/router/archive/get";
import { messageRouter } from "../src/router/message-router";
import { clearRouteModeForTest, getCodexRouteState, getUserRouteMode } from "../src/router/mode-state";
import type { InternalMessage } from "../src/platform/output";

const DATA_ROOT = path.resolve(process.cwd(), "data");

function makeMsg(userId: string, rawMessage: string, messageId: number): InternalMessage {
  return {
    message_id: messageId,
    message_type: "private",
    user_id: Number(userId),
    person_id: userId,
    raw_message: rawMessage,
    parsed_message: rawMessage,
    sender: { user_id: Number(userId), nickname: "test" },
  } as InternalMessage;
}

test("/codex 指令可切换模式并更新工作目录与线程配置", async () => {
  clearRouteModeForTest();
  const userId = "test_codex_cmd_user";

  assert.equal(getUserRouteMode(userId), "assistant");

  const onCmd = commandRegistry.match("/codex on C:\\repo\\demo");
  assert.ok(onCmd);
  const onReply = await onCmd.handler.execute(userId, onCmd.args);
  assert.match(onReply, /Codex 专控模式/);
  assert.equal(getUserRouteMode(userId), "codex");
  assert.equal(getCodexRouteState(userId).cwd, "C:\\repo\\demo");

  const threadCmd = commandRegistry.match("/codex thread thr_123");
  assert.ok(threadCmd);
  await threadCmd.handler.execute(userId, threadCmd.args);
  assert.equal(getCodexRouteState(userId).threadId, "thr_123");

  const offCmd = commandRegistry.match("/codex off");
  assert.ok(offCmd);
  const offReply = await offCmd.handler.execute(userId, offCmd.args);
  assert.match(offReply, /个人管家模式/);
  assert.equal(getUserRouteMode(userId), "assistant");
});

test("Codex 专控模式下消息只写审计归档，不创建或写入 agent/session", async () => {
  clearRouteModeForTest();
  const userId = `test_codex_route_${Date.now()}`;
  const userDataDir = path.join(DATA_ROOT, userId);

  try {
    await messageRouter(makeMsg(userId, "/codex on C:\\repo\\demo", 1001));
    assert.equal(getUserRouteMode(userId), "codex");

    const res = await messageRouter(makeMsg(userId, "帮我检查 build 报错", 1002));
    assert.ok(res.reply);
    assert.match(res.reply, /Codex 专控模式/);
    assert.equal(res.onReplySent, undefined);

    // 验证 session 目录未被创建
    const sessionDir = path.join(userDataDir, "session");
    assert.equal(fs.existsSync(sessionDir), false);

    // 验证审计归档已记录出站回复
    const currentSessionFile = path.join(userDataDir, "current-session.txt");
    const sid = fs.readFileSync(currentSessionFile, "utf-8").trim();
    const archived = archiveGet(sid);
    assert.ok(archived.some((m) => m.role === "assistant" && m.content === res.reply));
  } finally {
    clearRouteModeForTest();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
