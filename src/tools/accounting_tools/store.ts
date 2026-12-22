/**
 * 一木账号 JSON 配置、账单 SQLite 全量镜像与分时段聚合查询。
 */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export type Entity = Record<string, unknown>;
export type CategoryKinds = Record<string, "expense" | "income">;
export type AccountingConfig = {
  enabled: boolean;
  yimuUserId: string;
  token: string;
  email: string;
  password: string;
  intervalMinutes: number;
  baseUrl: string;
  categoryTypes: CategoryKinds;
  categoryNames: Record<string, string>;
};
export type Period = "day" | "week" | "month" | "year" | "all";
export type ReportOptions = { period: Period; date?: string; fromDate?: string; throughDate?: string; categoryId?: string; topN?: number };
type Kind = "expense" | "income" | "unknown";
type Totals = { income: number; expense: number; unknown: number; count: number };
export type AccountingReport = {
  period: Period;
  from: string | null;
  toExclusive: string | null;
  categoryId: string | null;
  currency: "CNY";
  sourceCursor: number;
  totals: Totals;
  categories: Array<{ categoryId: string; parentCategoryId: string; totals: Totals }>;
  topExpenses: Array<{ billId: string; date: string; amount: number; categoryId: string; parentCategoryId: string }>;
  quality: { unknownCount: number; excludedCount: number; invalidCount: number };
};

const shanghaiDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});
const defaultConfig: AccountingConfig = {
  enabled: false, yimuUserId: "", token: "", email: "", password: "", intervalMinutes: 30,
  baseUrl: "https://yimubill.com/api", categoryTypes: {}, categoryNames: {},
};

export function readAccountingConfig(configRoot: string): AccountingConfig {
  fs.mkdirSync(configRoot, { recursive: true });
  const jsonFile = path.join(configRoot, "yimu.json");
  if (fs.existsSync(jsonFile)) {
    const raw = JSON.parse(fs.readFileSync(jsonFile, "utf8")) as unknown;
    if (!isRecord(raw)) throw new Error("Invalid Yimu config");
    return validateConfig({ ...defaultConfig, ...raw });
  }
  const dbFile = path.join(configRoot, "yimu.sqlite");
  let settings = defaultConfig;
  if (fs.existsSync(dbFile)) {
    const db = new DatabaseSync(dbFile);
    try {
      const row = db.prepare("SELECT * FROM settings WHERE id=1").get() as Record<string, unknown> | undefined;
      if (row) {
        settings = validateConfig({
          enabled: row.enabled === 1, yimuUserId: row.yimu_user_id, token: row.token,
          email: row.email ?? "", password: row.password ?? "",
          intervalMinutes: row.interval_minutes, baseUrl: row.base_url,
          categoryTypes: JSON.parse(String(row.category_types_json)),
          categoryNames: row.category_names_json ? JSON.parse(String(row.category_names_json)) : {},
        });
      }
    } finally {
      db.close();
    }
  }
  writeAccountingConfig(jsonFile, settings);
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  return settings;
}

export function updateAccountingConfig(configRoot: string, patch: Partial<AccountingConfig>): void {
  const current = readAccountingConfig(configRoot);
  const next = validateConfig({ ...current, ...patch });
  writeAccountingConfig(path.join(configRoot, "yimu.json"), next);
}

function writeAccountingConfig(file: string, settings: AccountingConfig): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
    fs.renameSync(temporary, file);
  } catch (error) {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    throw error;
  }
}

function validateConfig(value: Entity): AccountingConfig {
  if (typeof value.enabled !== "boolean" || typeof value.yimuUserId !== "string" ||
      typeof value.token !== "string" || typeof value.email !== "string" ||
      typeof value.password !== "string" || typeof value.intervalMinutes !== "number" ||
      !Number.isInteger(value.intervalMinutes) || value.intervalMinutes < 1 ||
      typeof value.baseUrl !== "string" || !isRecord(value.categoryTypes) ||
      Object.values(value.categoryTypes).some((kind) => kind !== "expense" && kind !== "income") ||
      !isRecord(value.categoryNames) || Object.values(value.categoryNames).some((name) => typeof name !== "string" || !name.trim())) {
    throw new Error("Invalid Yimu config fields");
  }
  const url = new URL(value.baseUrl);
  if (url.protocol !== "https:") throw new Error("Yimu baseUrl must use HTTPS");
  return value as AccountingConfig;
}

function isRecord(value: unknown): value is Entity {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dateAt(timestamp: number): string {
  return shanghaiDate.format(new Date(timestamp));
}

function kindFor(bill: Entity, categories: CategoryKinds): Kind {
  const child = String(bill.childCategoryId ?? "");
  const parent = String(bill.parentCategoryId ?? "");
  return categories[child] ?? categories[parent] ?? "unknown";
}

function createSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS entities (
      kind TEXT NOT NULL, entity_id TEXT NOT NULL, raw_json TEXT NOT NULL,
      PRIMARY KEY (kind, entity_id)
    );
    CREATE TABLE IF NOT EXISTS bills (
      bill_id TEXT PRIMARY KEY,
      timestamp_ms INTEGER,
      date_zh TEXT,
      amount_cents INTEGER,
      parent_category_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      income_expense TEXT NOT NULL,
      excluded INTEGER NOT NULL,
      valid INTEGER NOT NULL,
      raw_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bills_date_idx ON bills(date_zh, income_expense);
    CREATE INDEX IF NOT EXISTS bills_category_date_idx ON bills(category_id, date_zh);
    CREATE INDEX IF NOT EXISTS bills_parent_date_idx ON bills(parent_category_id, date_zh);
    CREATE INDEX IF NOT EXISTS bills_amount_idx ON bills(income_expense, amount_cents DESC);
  `);
}

export function openAccountingDb(root: string, categories: CategoryKinds): DatabaseSync {
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, "yimu.sqlite");
  const db = new DatabaseSync(file);
  try {
    createSchema(db);
    if (getSyncCursor(db) === 0) migrateLegacy(db, path.join(root, "snapshot.json"), categories);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function migrateLegacy(db: DatabaseSync, file: string, categories: CategoryKinds): void {
  if (!fs.existsSync(file)) return;
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.entities) ||
      typeof parsed.cursor !== "number") throw new Error("Invalid legacy Yimu snapshot");
  const payload: Entity = { syncTime: parsed.cursor };
  for (const [kind, bucket] of Object.entries(parsed.entities)) {
    if (!isRecord(bucket)) throw new Error(`Invalid legacy ${kind} bucket`);
    payload[kind] = Object.values(bucket);
  }
  applySyncPayload(db, payload, categories);
}

export function getSyncCursor(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'cursor'").get() as { value: string } | undefined;
  return row ? Number(row.value) : 0;
}

export function getLastFullSyncAt(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'last_full_sync_at'").get() as { value: string } | undefined;
  const timestamp = Number(row?.value ?? 0);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
}

export function applyFullSyncPayload(db: DatabaseSync, payload: Entity, categories: CategoryKinds): void {
  if (!Array.isArray(payload.Bill)) throw new Error("Yimu full sync has no Bill list");
  writeSyncPayload(db, payload, categories, true);
}

export function applySyncPayload(db: DatabaseSync, payload: Entity, categories: CategoryKinds): void {
  writeSyncPayload(db, payload, categories, false);
}

function writeSyncPayload(db: DatabaseSync, payload: Entity, categories: CategoryKinds, replace: boolean): void {
  const previous = getSyncCursor(db);
  const cursor = payload.syncTime ?? payload.updateTime;
  if (typeof cursor !== "number" || !Number.isFinite(cursor) || cursor < 0 || (!replace && cursor < previous)) {
    throw new Error("Invalid Yimu sync cursor");
  }
  const insertEntity = db.prepare("INSERT INTO entities(kind, entity_id, raw_json) VALUES (?, ?, ?) ON CONFLICT(kind, entity_id) DO UPDATE SET raw_json = excluded.raw_json");
  const insertBill = db.prepare(`
    INSERT INTO bills(bill_id,timestamp_ms,date_zh,amount_cents,parent_category_id,category_id,income_expense,excluded,valid,raw_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(bill_id) DO UPDATE SET
      timestamp_ms=excluded.timestamp_ms,date_zh=excluded.date_zh,amount_cents=excluded.amount_cents,
      parent_category_id=excluded.parent_category_id,category_id=excluded.category_id,
      income_expense=excluded.income_expense,excluded=excluded.excluded,valid=excluded.valid,raw_json=excluded.raw_json
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (replace) db.exec("DELETE FROM bills; DELETE FROM entities;");
    for (const [kind, items] of Object.entries(payload)) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (!isRecord(item)) throw new Error(`Invalid ${kind} record`);
        const id = item.id ?? item._id ?? item.billId ?? item.categoryId;
        if (typeof id !== "string" && typeof id !== "number") throw new Error(`Missing ${kind} id`);
        const entityId = String(id);
        const raw = JSON.stringify(item);
        insertEntity.run(kind, entityId, raw);
        if (kind !== "Bill") continue;
        const timestamp = item.time;
        const amount = item.cost;
        const valid = typeof timestamp === "number" && Number.isFinite(timestamp) &&
          !Number.isNaN(new Date(timestamp).getTime()) && typeof amount === "number" && Number.isFinite(amount);
        const parentId = String(item.parentCategoryId ?? "unknown");
        const categoryId = String(item.childCategoryId ?? parentId);
        insertBill.run(
          entityId,
          valid ? timestamp : null,
          valid ? dateAt(timestamp as number) : null,
          valid ? Math.round((amount as number) * 100) : null,
          parentId, categoryId, kindFor(item, categories), item.notIntoTotal === true ? 1 : 0,
          valid ? 1 : 0, raw,
        );
      }
    }
    db.prepare("INSERT INTO meta(key,value) VALUES ('cursor',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(String(cursor));
    if (replace) db.prepare("INSERT INTO meta(key,value) VALUES ('last_full_sync_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(String(Date.now()));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function reclassifyBills(db: DatabaseSync, categories: CategoryKinds): void {
  const signature = JSON.stringify(Object.entries(categories).sort(([a], [b]) => a.localeCompare(b)));
  const saved = db.prepare("SELECT value FROM meta WHERE key='category_signature'").get() as { value: string } | undefined;
  if (saved?.value === signature) return;
  const rows = db.prepare("SELECT bill_id, raw_json FROM bills").all() as Array<{ bill_id: string; raw_json: string }>;
  const update = db.prepare("UPDATE bills SET income_expense=? WHERE bill_id=?");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of rows) update.run(kindFor(JSON.parse(row.raw_json) as Entity, categories), row.bill_id);
    db.prepare("INSERT INTO meta(key,value) VALUES ('category_signature',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(signature);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function addDays(date: string, count: number): string {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + count);
  return result.toISOString().slice(0, 10);
}

function bounds(options: ReportOptions): [string | null, string | null] {
  if (options.period === "all") return [null, null];
  const date = options.date ?? dateAt(Date.now());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new Error("Invalid report date");
  }
  if (options.period === "day") return [date, addDays(date, 1)];
  if (options.period === "week") {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const start = addDays(date, -((weekday + 6) % 7));
    return [start, addDays(start, 7)];
  }
  if (options.period === "month") {
    const start = `${date.slice(0, 7)}-01`;
    const [year, month] = date.split("-").map(Number);
    const end = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
    return [start, end];
  }
  const start = `${date.slice(0, 4)}-01-01`;
  return [start, `${Number(date.slice(0, 4)) + 1}-01-01`];
}

function totals(row: Record<string, unknown> | undefined): Totals {
  return {
    income: Number(row?.income_cents ?? 0) / 100,
    expense: Number(row?.expense_cents ?? 0) / 100,
    unknown: Number(row?.unknown_cents ?? 0) / 100,
    count: Number(row?.bill_count ?? 0),
  };
}

export function queryAccountingReport(db: DatabaseSync, options: ReportOptions): AccountingReport {
  if (!["day", "week", "month", "year", "all"].includes(options.period)) throw new Error("Invalid report period");
  const topN = options.topN ?? 10;
  if (!Number.isInteger(topN) || topN < 1 || topN > 100) throw new Error("topN must be 1–100");
  const [periodStart, periodEnd] = bounds(options);
  let from = periodStart;
  if (options.fromDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options.fromDate) || Number.isNaN(Date.parse(`${options.fromDate}T00:00:00Z`))
      || (periodStart && options.fromDate < periodStart) || (periodEnd && options.fromDate >= periodEnd)) {
      throw new Error("Invalid report fromDate");
    }
    from = options.fromDate;
  }
  let toExclusive = periodEnd;
  if (options.throughDate) {
    const throughDate = options.throughDate;
    if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(throughDate) || Number.isNaN(Date.parse(`${throughDate}T00:00:00Z`))) {
      throw new Error("Invalid report throughDate");
    }
    const requestedEnd = addDays(throughDate, 1);
    if (requestedEnd <= from) throw new Error("Report throughDate precedes period");
    toExclusive = periodEnd && requestedEnd > periodEnd ? periodEnd : requestedEnd;
  }
  const filter = `valid=1 AND excluded=0
    AND (? IS NULL OR date_zh >= ?) AND (? IS NULL OR date_zh < ?)
    AND (? IS NULL OR category_id = ? OR parent_category_id = ?)`;
  const args = [from, from, toExclusive, toExclusive,
    options.categoryId ?? null, options.categoryId ?? null, options.categoryId ?? null];
  const aggregate = `
    COUNT(*) AS bill_count,
    COALESCE(SUM(CASE WHEN income_expense='income' THEN amount_cents ELSE 0 END),0) AS income_cents,
    COALESCE(SUM(CASE WHEN income_expense='expense' THEN amount_cents ELSE 0 END),0) AS expense_cents,
    COALESCE(SUM(CASE WHEN income_expense='unknown' THEN amount_cents ELSE 0 END),0) AS unknown_cents`;
  const overall = db.prepare(`SELECT ${aggregate} FROM bills WHERE ${filter}`).get(...args) as Record<string, unknown>;
  const grouped = db.prepare(`SELECT category_id,parent_category_id,${aggregate} FROM bills WHERE ${filter}
    GROUP BY category_id,parent_category_id ORDER BY expense_cents DESC, category_id`).all(...args) as Array<Record<string, unknown>>;
  const top = db.prepare(`SELECT bill_id,date_zh,amount_cents,category_id,parent_category_id FROM bills
    WHERE ${filter} AND income_expense='expense' AND amount_cents > 0
    ORDER BY amount_cents DESC, timestamp_ms DESC LIMIT ?`).all(...args, topN) as Array<Record<string, unknown>>;
  const quality = db.prepare(`SELECT
    SUM(CASE WHEN income_expense='unknown' AND valid=1 AND excluded=0 THEN 1 ELSE 0 END) AS unknown_count,
    SUM(CASE WHEN excluded=1 THEN 1 ELSE 0 END) AS excluded_count,
    SUM(CASE WHEN valid=0 THEN 1 ELSE 0 END) AS invalid_count
    FROM bills WHERE (? IS NULL OR date_zh >= ?) AND (? IS NULL OR date_zh < ?)
    AND (? IS NULL OR category_id = ? OR parent_category_id = ?)`)
    .get(from, from, toExclusive, toExclusive,
      options.categoryId ?? null, options.categoryId ?? null, options.categoryId ?? null) as Record<string, unknown>;
  return {
    period: options.period, from, toExclusive, categoryId: options.categoryId ?? null,
    currency: "CNY", sourceCursor: getSyncCursor(db), totals: totals(overall),
    categories: grouped.map((row) => ({
      categoryId: String(row.category_id), parentCategoryId: String(row.parent_category_id), totals: totals(row),
    })),
    topExpenses: top.map((row) => ({
      billId: String(row.bill_id), date: String(row.date_zh), amount: Number(row.amount_cents) / 100,
      categoryId: String(row.category_id), parentCategoryId: String(row.parent_category_id),
    })),
    quality: { unknownCount: Number(quality.unknown_count ?? 0), excludedCount: Number(quality.excluded_count ?? 0),
      invalidCount: Number(quality.invalid_count ?? 0) },
  };
}

export function countBills(db: DatabaseSync): number {
  const row = db.prepare("SELECT COUNT(*) AS count FROM bills").get() as { count: number };
  return Number(row.count);
}

/** 返回可同步为日期标记的完整账单原始记录。 */
export function readBillsForMarkers(db: DatabaseSync) {
  const rows = db.prepare("SELECT bill_id, timestamp_ms, raw_json, amount_cents, income_expense, category_id, parent_category_id, excluded FROM bills WHERE valid=1 AND timestamp_ms IS NOT NULL")
    .all() as Array<{ bill_id: string; timestamp_ms: number; raw_json: string; amount_cents: number; income_expense: Kind;
      category_id: string; parent_category_id: string; excluded: number }>;
  return rows.map(row => ({
    billId: row.bill_id, timestamp: row.timestamp_ms, raw: JSON.parse(row.raw_json) as Entity,
    cents: row.amount_cents, kind: row.income_expense,
    categoryId: row.category_id, parentCategoryId: row.parent_category_id, excluded: row.excluded === 1,
  }));
}

export type CategoryEntry = {
  categoryId: string;
  parentCategoryId: string;
  name: string | null;
  parentName: string | null;
  fullName: string | null;
};

/** 从已同步分类实体与用户确认的映射生成账单实际用到的分类目录。 */
export function getCategoryCatalog(db: DatabaseSync, overrides: Record<string, string> = {}): CategoryEntry[] {
  const names = new Map<string, string>(Object.entries(overrides));
  const observed = new Map<string, Set<string>>();
  const billRows = db.prepare("SELECT category_id,parent_category_id,raw_json FROM bills")
    .all() as Array<{ category_id: string; parent_category_id: string; raw_json: string }>;
  for (const row of billRows) {
    const bill = JSON.parse(row.raw_json) as Entity;
    let shared: unknown = bill.billShareInfo;
    if (typeof shared === "string") {
      try { shared = JSON.parse(shared); } catch { shared = null; }
    }
    if (!isRecord(shared)) continue;
    for (const [id, value] of [
      [row.parent_category_id, shared.parentCategoryName],
      [row.category_id, shared.childCategoryName],
    ] as const) {
      if (typeof value !== "string" || !value.trim()) continue;
      const variants = observed.get(id) ?? new Set<string>();
      variants.add(value.trim());
      observed.set(id, variants);
    }
  }
  for (const [id, variants] of observed) {
    if (!names.has(id) && variants.size === 1) names.set(id, [...variants][0]);
  }
  const entities = db.prepare("SELECT kind,entity_id,raw_json FROM entities WHERE kind IN ('ParentCategory','ChildCategory')")
    .all() as Array<{ kind: string; entity_id: string; raw_json: string }>;
  for (const row of entities) {
    const item = JSON.parse(row.raw_json) as Entity;
    const id = item.categoryId ?? item.id ?? row.entity_id;
    if ((typeof id === "number" || typeof id === "string") && typeof item.categoryName === "string" &&
        item.categoryName.trim() && !names.has(String(id))) names.set(String(id), item.categoryName.trim());
  }
  const rows = db.prepare("SELECT DISTINCT category_id,parent_category_id FROM bills ORDER BY parent_category_id,category_id")
    .all() as Array<{ category_id: string; parent_category_id: string }>;
  return rows.map((row) => {
    const parentName = names.get(row.parent_category_id) ?? null;
    const name = names.get(row.category_id) ?? parentName;
    return {
      categoryId: row.category_id,
      parentCategoryId: row.parent_category_id,
      name,
      parentName,
      fullName: name && parentName && name !== parentName ? `${parentName}/${name}` : name,
    };
  });
}
