/**
 * 验证一木 JSON 配置迁移、账单聚合、时间边界和最大消费排序。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { applyFullSyncPayload, applySyncPayload, getCategoryCatalog, getLastFullSyncAt, getSyncCursor, openAccountingDb, queryAccountingReport, readAccountingConfig, updateAccountingConfig } from "../src/tools/accounting_tools/store";

function makeConfigTestRoot(): string {
  const root = path.join(process.cwd(), "data", `accounting-test-${randomUUID()}`, "config");
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function removeConfigTestRoot(root: string): void {
  const dataRoot = path.resolve(process.cwd(), "data");
  const userRoot = path.dirname(path.resolve(root));
  if (!/^accounting-test-[0-9a-f-]+$/i.test(path.relative(dataRoot, userRoot))) {
    throw new Error("Unsafe test cleanup path");
  }
  fs.rmSync(userRoot, { recursive: true, force: true });
}

test("按日周月年与全部时间聚合，支持分类和最大 N 笔消费", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yimu-accounting-test-"));
  const db = openAccountingDb(root, { "3": "expense", "9": "income" });
  t.after(() => {
    db.close();
    if (path.relative(os.tmpdir(), root).startsWith("..")) throw new Error("Unsafe test cleanup path");
    fs.rmSync(root, { recursive: true, force: true });
  });
  const at = (value: string) => Date.parse(value);
  applySyncPayload(db, {
    syncTime: 100,
    Bill: [
      { id: 1, cost: 12.34, time: at("2026-10-10T16:30:00Z"), parentCategoryId: 3, childCategoryId: 31,
        billShareInfo: JSON.stringify({ parentCategoryName: "餐饮", childCategoryName: "早餐" }) },
      { id: 2, cost: 100, time: at("2026-10-10T17:00:00Z"), parentCategoryId: 9, childCategoryId: 91,
        billShareInfo: JSON.stringify({ parentCategoryName: "收入", childCategoryName: "家庭支持" }) },
      { id: 3, cost: 50, time: at("2026-10-10T18:00:00Z"), parentCategoryId: 3, notIntoTotal: true },
      { id: 4, cost: 20, time: at("2026-10-04T16:00:00Z"), parentCategoryId: 3, childCategoryId: 31 },
      { id: 5, cost: 2, time: at("2026-10-10T19:00:00Z"), parentCategoryId: 42 },
    ],
  }, { "3": "expense", "9": "income" });
  const day = queryAccountingReport(db, { period: "day", date: "2026-10-11", topN: 1 });
  assert.deepEqual(day.totals, { income: 100, expense: 12.34, unknown: 2, count: 3 });
  assert.deepEqual(day.topExpenses.map((item) => item.billId), ["1"]);
  assert.equal(day.quality.excludedCount, 1);
  assert.equal(queryAccountingReport(db, { period: "week", date: "2026-10-11" }).totals.expense, 32.34);
  const weekThroughSaturday = queryAccountingReport(db, { period: "week", date: "2026-10-10", throughDate: "2026-10-10" });
  assert.equal(weekThroughSaturday.totals.expense, 20);
  assert.equal(weekThroughSaturday.toExclusive, "2026-10-11");
  const recent = queryAccountingReport(db, { period: "all", fromDate: "2026-10-06", throughDate: "2026-10-11" });
  assert.equal(recent.totals.expense, 12.34);
  assert.equal(recent.from, "2026-10-06");
  assert.equal(recent.toExclusive, "2026-10-12");
  assert.equal(queryAccountingReport(db, { period: "week", date: "2026-10-04" }).totals.expense, 0);
  assert.equal(queryAccountingReport(db, { period: "month", date: "2026-10-11" }).totals.expense, 32.34);
  assert.equal(queryAccountingReport(db, { period: "year", date: "2026-10-11" }).totals.expense, 32.34);
  assert.equal(queryAccountingReport(db, { period: "all" }).totals.expense, 32.34);
  assert.equal(queryAccountingReport(db, { period: "all", categoryId: "3" }).totals.expense, 32.34);
  assert.equal(getSyncCursor(db), 100);
  const catalog = getCategoryCatalog(db);
  assert.equal(catalog.find((item) => item.categoryId === "31")?.fullName, "餐饮/早餐");
  assert.equal(catalog.find((item) => item.categoryId === "91")?.fullName, "收入/家庭支持");
});

test("全量账本替换旧快照，并在无效响应时保留原数据", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yimu-full-sync-test-"));
  const db = openAccountingDb(root, {});
  t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const bill = (id: number) => ({ id, cost: id, time: Date.parse("2026-10-17T08:00:00+08:00") });
  applyFullSyncPayload(db, { syncTime: 200, Bill: [bill(1), bill(2)] }, {});
  assert.ok(getLastFullSyncAt(db) > 0);
  applyFullSyncPayload(db, { syncTime: 100, Bill: [bill(2)] }, {});
  assert.deepEqual(db.prepare("SELECT bill_id FROM bills").all().map((row) => row.bill_id), ["2"]);
  assert.equal(getSyncCursor(db), 100);
  assert.throws(() => applyFullSyncPayload(db, { syncTime: 300 }, {}), /Bill list/);
  assert.deepEqual(db.prepare("SELECT bill_id FROM bills").all().map((row) => row.bill_id), ["2"]);
});

test("账号配置使用 JSON，并可局部更新", (t) => {
  const root = makeConfigTestRoot();
  t.after(() => removeConfigTestRoot(root));
  const old = path.join(root, "yimu.json");
  fs.writeFileSync(old, JSON.stringify({ enabled: true, yimuUserId: "42", token: "secret", intervalMinutes: 30,
    baseUrl: "https://yimubill.com/api", categoryTypes: { "9": "income" } }), "utf8");
  const settings = readAccountingConfig(root);
  assert.equal(settings.yimuUserId, "42");
  assert.equal(fs.existsSync(old), true);
  assert.equal(fs.existsSync(path.join(root, "yimu.sqlite")), false);
  updateAccountingConfig(root, { intervalMinutes: 15 });
  assert.equal(readAccountingConfig(root).intervalMinutes, 15);
  assert.equal(readAccountingConfig(root).token, "secret");
  assert.equal(readAccountingConfig(root).email, "");
  assert.equal(readAccountingConfig(root).password, "");
  updateAccountingConfig(root, { email: "user@example.com", password: "private-password" });
  assert.equal(readAccountingConfig(root).email, "user@example.com");
  assert.equal(readAccountingConfig(root).password, "private-password");
  assert.equal(JSON.parse(fs.readFileSync(old, "utf8")).password, "private-password");
});

test("旧配置 SQLite 迁移为 JSON，保留登录凭据与分类映射", (t) => {
  const root = makeConfigTestRoot();
  t.after(() => removeConfigTestRoot(root));
  const dbFile = path.join(root, "yimu.sqlite");
  const db = new DatabaseSync(dbFile);
  try {
    db.exec(`CREATE TABLE settings (
      id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL, yimu_user_id TEXT NOT NULL,
      token TEXT NOT NULL, email TEXT NOT NULL, password TEXT NOT NULL,
      interval_minutes INTEGER NOT NULL, base_url TEXT NOT NULL,
      category_types_json TEXT NOT NULL, category_names_json TEXT NOT NULL
    )`);
    db.prepare("INSERT INTO settings VALUES (1,?,?,?,?,?,?,?,?,?)").run(
      1, "42", "old-token", "user@example.com", "private-password", 15,
      "https://yimubill.com/api", JSON.stringify({ "9": "income" }), JSON.stringify({ "9": "收入" }),
    );
  } finally {
    db.close();
  }
  const settings = readAccountingConfig(root);
  assert.equal(settings.token, "old-token");
  assert.equal(settings.email, "user@example.com");
  assert.equal(settings.password, "private-password");
  assert.equal(settings.categoryTypes["9"], "income");
  assert.equal(settings.categoryNames["9"], "收入");
  assert.equal(fs.existsSync(dbFile), false);
  assert.equal(fs.existsSync(path.join(root, "yimu.json")), true);
});
