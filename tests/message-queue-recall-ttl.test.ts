/**
 * 测试消息队列撤回 ID 的短期 TTL 防抖行为。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { config } from "../src/config/output";
import { isRecalled, MessageQueue } from "../src/router/message-queue";

test("撤回 ID 在 TTL 内有效，过期后惰性清理", () => {
  const originalNow = Date.now;
  const originalTtl = config.agent.recalledIdTtlSeconds;
  const queue = new MessageQueue();

  try {
    let current = 1_000_000;
    Date.now = () => current;
    config.agent.recalledIdTtlSeconds = 300;

    queue.recall("u_ttl", 101);
    assert.equal(isRecalled(101), true);

    current += 299_000;
    assert.equal(isRecalled(101), true);

    current += 2_000;
    assert.equal(isRecalled(101), false);
  } finally {
    Date.now = originalNow;
    config.agent.recalledIdTtlSeconds = originalTtl;
  }
});

test("重复记录同一撤回 ID 会刷新过期时间", () => {
  const originalNow = Date.now;
  const originalTtl = config.agent.recalledIdTtlSeconds;
  const queue = new MessageQueue();

  try {
    let current = 2_000_000;
    Date.now = () => current;
    config.agent.recalledIdTtlSeconds = 300;

    queue.recall("u_ttl", 202);
    current += 250_000;
    queue.recall("u_ttl", 202);

    current += 100_000;
    assert.equal(isRecalled(202), true);

    current += 201_000;
    assert.equal(isRecalled(202), false);
  } finally {
    Date.now = originalNow;
    config.agent.recalledIdTtlSeconds = originalTtl;
  }
});

test("TTL 为 0 时不保留撤回 ID", () => {
  const originalTtl = config.agent.recalledIdTtlSeconds;
  const queue = new MessageQueue();

  try {
    config.agent.recalledIdTtlSeconds = 0;
    queue.recall("u_ttl", 303);

    assert.equal(isRecalled(303), false);
  } finally {
    config.agent.recalledIdTtlSeconds = originalTtl;
  }
});
