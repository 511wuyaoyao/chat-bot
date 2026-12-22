/**
 * 验证一木只读同步在认证失效后自动登录、持久化 token，并仅重试一次。
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import "../src/tools/schedule_tools/register-marker-tools";
import { toolRegistry } from "../src/agent/tool-registry";
import { syncAccountingUser } from "../src/tools/accounting_tools/engine";
import { readAccountingConfig, updateAccountingConfig } from "../src/tools/accounting_tools/store";

function removeTestUser(root: string): void {
  const dataRoot = path.resolve(process.cwd(), "data");
  const relative = path.relative(dataRoot, path.resolve(root));
  if (!/^accounting-test-[0-9a-f-]+$/i.test(relative)) throw new Error("Unsafe test cleanup path");
  fs.rmSync(root, { recursive: true, force: true });
}

test("认证失效时登录并使用新 token 重试查询", async (t) => {
  const personId = `accounting-test-${randomUUID()}`;
  const root = path.join(process.cwd(), "data", personId);
  const configRoot = path.join(root, "config");
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; token: string }> = [];
  t.after(() => {
    globalThis.fetch = originalFetch;
    removeTestUser(root);
  });
  updateAccountingConfig(configRoot, {
    enabled: true, yimuUserId: "42", token: "expired-token", email: "user@example.com",
    password: "private-password", intervalMinutes: 30,
  });
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const token = String((init?.headers as Record<string, string> | undefined)?.token ?? "");
    calls.push({ url, token });
    if (url.endsWith("/user/getUserEmail")) {
      assert.equal(init?.method, "POST");
      assert.match(String(init?.body), /email=user%40example\.com&password=[0-9A-F]+/);
      assert.doesNotMatch(String(init?.body), /private-password/);
      return Response.json({ code: 0, token: "fresh-token", result: { id: 42 } });
    }
    if (token === "expired-token") return Response.json({ code: 1, msg: "token_error" });
    assert.equal(token, "fresh-token");
    return Response.json({ code: 0, result: { syncTime: 100, Bill: [] } });
  }) as typeof fetch;

  assert.equal(await syncAccountingUser(personId), true);
  assert.equal(calls.length, 3);
  assert.equal(calls.filter((call) => call.url.endsWith("/updateTime/getUpdateDataPage/42/0")).length, 2);
  assert.equal(readAccountingConfig(configRoot).token, "fresh-token");
});

test("非认证错误不会触发登录或重试", async (t) => {
  const personId = `accounting-test-${randomUUID()}`;
  const root = path.join(process.cwd(), "data", personId);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  t.after(() => {
    globalThis.fetch = originalFetch;
    removeTestUser(root);
  });
  updateAccountingConfig(path.join(root, "config"), {
    enabled: true, yimuUserId: "42", token: "valid-token", email: "user@example.com", password: "private-password",
  });
  globalThis.fetch = (async () => {
    calls += 1;
    return Response.json({ code: 500, msg: "server error" }, { status: 500 });
  }) as typeof fetch;

  await assert.rejects(syncAccountingUser(personId), /Yimu HTTP 500/);
  assert.equal(calls, 1);
});

test("新 token 仍被拒绝时停止重试", async (t) => {
  const personId = `accounting-test-${randomUUID()}`;
  const root = path.join(process.cwd(), "data", personId);
  const configRoot = path.join(root, "config");
  const originalFetch = globalThis.fetch;
  let loginCount = 0;
  let queryCount = 0;
  t.after(() => {
    globalThis.fetch = originalFetch;
    removeTestUser(root);
  });
  updateAccountingConfig(configRoot, {
    enabled: true, yimuUserId: "42", token: "expired-token", email: "user@example.com", password: "private-password",
  });
  globalThis.fetch = (async (input) => {
    if (String(input).endsWith("/user/getUserEmail")) {
      loginCount += 1;
      return Response.json({ code: 0, token: "fresh-token", result: { id: 42 } });
    }
    queryCount += 1;
    return Response.json({ code: 401, msg: "token已过期" });
  }) as typeof fetch;

  await assert.rejects(syncAccountingUser(personId), /Yimu authentication expired/);
  assert.equal(loginCount, 1);
  assert.equal(queryCount, 2);
});

test("每次账单工具调用都等待游标零的全量同步", async (t) => {
  const personId = `accounting-test-${randomUUID()}`;
  const root = path.join(process.cwd(), "data", personId);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  t.after(() => { globalThis.fetch = originalFetch; removeTestUser(root); });
  updateAccountingConfig(path.join(root, "config"), {
    enabled: true, yimuUserId: "42", token: "valid-token", categoryTypes: { "3": "expense" },
  });
  globalThis.fetch = (async (input) => {
    assert.match(String(input), /\/updateTime\/getUpdateDataPage\/42\/0$/);
    calls += 1;
    const bill = (id: number) => ({ id, cost: id, time: Date.parse("2026-10-17T08:00:00+08:00"), parentCategoryId: 3 });
    return Response.json({ code: 0, result: { syncTime: calls, Bill: calls === 1 ? [bill(1), bill(2)] : [bill(2)] } });
  }) as typeof fetch;
  const first = await toolRegistry.execute("get_markers", { type: "transaction", mode: "summary" }, personId) as { success: boolean; totals: { count: number } };
  const second = await toolRegistry.execute("get_markers", { type: "transaction", mode: "summary" }, personId) as { success: boolean; totals: { count: number } };
  assert.equal(first.success, true);
  assert.equal(first.totals.count, 2);
  assert.equal(second.success, true);
  assert.equal(second.totals.count, 1);
  assert.equal(calls, 2);
});
