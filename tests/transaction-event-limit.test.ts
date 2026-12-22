/**
 * 验证事务日志的保留、查询与注意力上下文隔离。
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import {
  clearTransactionEventStoreForTest,
  emitTransactionEvent,
  recentTransactionEvents,
  setTransactionEventStorageRootForTest,
  TransactionEvent,
} from "../src/agent/transaction-event/output";
import { buildAttention } from "../src/agent/attention/output";

test("Topic 工具回执正常落盘且可限量查询，所有 Agent 的注意力都不含事务摘要", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-txn-"));
  setTransactionEventStorageRootForTest(root);

  try {
    for (let index = 1; index <= 3; index += 1) {
      emitTransactionEvent(buildEvent(index));
    }

    const file = path.join(root, "user-1", "session", "main-1", "transaction-events.json");
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).length, 3);
    for (const session of ["main-1", "main-1_topic", "main-1_exec"]) {
      assert.doesNotMatch(buildAttention("user-1", session), /最近后台事务事件|条目[123]/);
    }
    assert.deepEqual(recentTransactionEvents("user-1", "main-1", 0), []);
    assert.deepEqual(recentTransactionEvents("user-1", "main-1", -1), []);
    assert.equal(recentTransactionEvents("user-1", "main-1", 2).length, 2);
    assert.equal(recentTransactionEvents("user-1", "main-1", 5).length, 3);
  } finally {
    clearTransactionEventStoreForTest();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function buildEvent(index: number): TransactionEvent {
  return {
    type: "tool.completed",
    userId: "user-1",
    sessionId: "main-1_topic",
    mainSessionId: "main-1",
    actor: "topic-agent",
    toolName: "add_entry",
    args: { title: `条目${index}` },
  };
}
