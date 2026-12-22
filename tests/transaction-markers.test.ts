// 用隔离账本验证统一标记查询、分页、统计和 Agent 写入边界。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import "../src/tools";
import { toolRegistry } from "../src/agent/tool-registry";
import { configureAccountingUser, getAccountingReport } from "../src/tools/accounting_tools/output";
import { readMarkers } from "../src/tools/schedule_tools/marker/output";

test("查洗衣交易按地点和备注取交集，分页、汇总和只读保护共用同一份账本", async t => {
  const uid = "test-marker-" + randomUUID();
  const root = path.resolve("data", uid);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  configureAccountingUser(uid, {
    enabled: true, yimuUserId: "42", token: "test",
    categoryTypes: { "1": "expense", "2": "income" }, categoryNames: { "1": "生活", "11": "水费", "2": "工资" },
  });
  const bill = (id: number, cost: number, day: number, poiAddress: string, remark = "小兰智慧") => ({
    id, cost, time: Date.parse(`2026-12-${day}T13:0${id}:00+08:00`), parentCategoryId: 1,
    childCategoryId: 11, poiAddress, remark,
  });
  const bills = [
    bill(1, 1.7, 19, "东门"), bill(2, 1.5, 19, "西门"), bill(3, 69.8, 20, "东门", "其他商家"),
    bill(4, -0.1, 20, "东门"), { ...bill(5, 9, 20, "东门"), notIntoTotal: true },
    { id: 6, cost: 30, time: Date.parse("2026-12-20T16:00:00+08:00"), parentCategoryId: 2 },
  ];
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => Response.json({ syncTime: ++calls, Bill: bills }));
  const run = (name: string, args: Record<string, unknown>) => toolRegistry.execute(name, args, uid) as Promise<any>;
  const query = (args: Record<string, unknown>) => run("get_markers", { type: "transaction", ...args });
  const filters = { remark: "小兰", location: "东门", category: "生活", direction: "expense", limit: 1 };
  const first = await query(filters);
  assert.equal(first.sync, "fresh");
  assert.equal(first.total, 3);
  assert.equal(first.markers[0].excluded, true);
  assert.equal(first.markers[0].category, "生活/水费");
  assert.equal(first.markers[0].remark, "小兰智慧");
  assert.equal(first.markers[0].location, "东门");
  assert.equal(first.markers[0].occurredAt, "2026-12-20 13:05");
  assert.doesNotMatch(JSON.stringify(first), /yimu-bill:|raw_json|billId/);
  const next = await query({ ...filters, cursor: first.nextCursor });
  assert.equal(next.markers[0].amount, -0.1);
  const last = await query({ ...filters, cursor: next.nextCursor });
  assert.equal(last.markers[0].amount, 1.7);
  assert.equal(last.nextCursor, null);
  assert.equal(calls, 1);
  const summary = await query({ ...filters, mode: "summary", groupBy: "day" });
  assert.deepEqual(summary.totals, { income: 0, expense: 1.6, unknown: 0, count: 2 });
  assert.equal(summary.excludedCount, 1);
  assert.equal(summary.groups.length, 1);
  assert.equal(summary.groups[0].expense, 1.7);
  const all = await query({ mode: "summary", groupBy: "month" });
  assert.deepEqual(all.totals, getAccountingReport(uid, { period: "all" }).totals);
  assert.equal(all.groups[0].key, "2026-12");
  const match = await query({ keyword: "智慧", fromDate: "2026-12-19", toDate: "2026-12-19",
    sortBy: "amount", minAmount: 1.5, maxAmount: 1.7 });
  assert.deepEqual(match.markers.map((m: any) => m.amount), [1.7, 1.5]);
  const markerId = " " + first.markers[0].id + " ";
  assert.equal((await run("update_marker", { markerId, title: "改名" })).success, false);
  assert.equal((await run("delete_marker", { markerId })).success, false);
  assert.equal((await run("create_marker", { title: "伪造", sourceText: " yimu-bill:7",
    timeRules: [{ startAt: "2026-12-20", endAt: "2026-12-20" }] })).success, false);
  assert.equal(readMarkers(uid).length, 6);
  const before = calls;
  assert.equal((await run("get_markers", { type: "normal", status: "all" })).total, 0);
  assert.equal((await query({ minAmount: 5, maxAmount: 2 })).success, false);
  assert.equal((await query({ mode: "summary", type: "normal" })).success, false);
  assert.equal(calls, before);
  bills.splice(4, 1);
  assert.equal((await query({ remark: "小兰", location: "东门" })).total, 2);
  assert.equal(readMarkers(uid).length, 5);
});
