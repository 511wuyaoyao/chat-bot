/**
 * 一木记账按用户全量同步，并通过 SQLite 提供统计查询。
 */

import { notifyDataChange } from "../../utils/output";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "../../config/output";
import { logger } from "../../utils/logger";
import { ACCOUNTING_MESSAGES } from "../../messages";
import {
  applyFullSyncPayload, countBills, getCategoryCatalog, getLastFullSyncAt, getSyncCursor, openAccountingDb, queryAccountingReport,
  readAccountingConfig, reclassifyBills, updateAccountingConfig,
} from "./store";
import type { AccountingConfig, AccountingReport, Entity, ReportOptions } from "./store";
import { readBillsForMarkers } from "./store";
import { createMarker, deleteMarker, readMarkers, registerTransactionSource, updateMarker } from "../schedule_tools/marker/output";
import type { Marker } from "../schedule_tools/marker/output";
import { nowLocal } from "../../utils/time-utils";

const ROOT = path.resolve(process.cwd(), "data");
const USER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const inFlight = new Map<string, Promise<boolean>>();
const FULL_SYNC_INTERVAL_MS = 24 * 60 * 60_000;
const RETRY_INTERVAL_MS = 30 * 60_000;
const PASSWORD_KEY = Buffer.from("YMJZWangHangZhou", "utf8");

class YimuAuthenticationError extends Error {}

function isAuthFailure(status: number | undefined, envelope: Entity | undefined): boolean {
  if (status === 401 || status === 403 || envelope?.code === 401 || envelope?.code === 403) return true;
  const message = String(envelope?.msg ?? envelope?.message ?? "");
  if (message === "token_error") return true;
  return /token.{0,20}(过期|失效|无效|expired|invalid)|(?:过期|失效|无效).{0,20}token|未登录|请先登录|登录已过期|登录失效/i.test(message);
}

async function requestSync(url: string, token: string): Promise<unknown> {
  const response = await fetch(url, { headers: { token }, signal: AbortSignal.timeout(30_000) });
  const body = await response.json().catch(() => null) as unknown;
  const envelope = typeof body === "object" && body !== null && !Array.isArray(body) ? body as Entity : undefined;
  if (isAuthFailure(response.status, envelope)) throw new YimuAuthenticationError("Yimu authentication expired");
  if (!response.ok) throw new Error(`Yimu HTTP ${response.status}`);
  return body;
}

async function loginAndSaveToken(configRoot: string, settings: AccountingConfig): Promise<string> {
  if (!settings.email || !settings.password) throw new Error("Yimu email/password missing for automatic login");
  const cipher = crypto.createCipheriv("aes-128-ecb", PASSWORD_KEY, null);
  const password = Buffer.concat([cipher.update(settings.password, "utf8"), cipher.final()]).toString("hex").toUpperCase();
  const baseUrl = settings.baseUrl.replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/user/getUserEmail`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json, text/plain, */*",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
      origin: new URL(baseUrl).origin,
      referer: `${new URL(baseUrl).origin}/`,
    },
    body: new URLSearchParams({ email: settings.email, password }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Yimu login HTTP ${response.status}`);
  const body = await response.json() as Entity;
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      (body.code !== 0 && body.code !== 200) || typeof body.token !== "string" || !body.token) {
    throw new Error("Yimu login failed or returned no token");
  }
  const user = body.result ?? body.data;
  if (user && typeof user === "object" && !Array.isArray(user)) {
    const id = (user as Entity).userId ?? (user as Entity).id;
    if (id !== undefined && String(id) !== settings.yimuUserId) {
      throw new Error("Yimu login account does not match configured user ID");
    }
  }
  updateAccountingConfig(configRoot, { token: body.token });
  return body.token;
}

function userRoot(personId: string): string {
  if (!USER_ID.test(personId)) throw new Error("Invalid personId");
  return path.join(ROOT, personId);
}

function accountingRoot(personId: string): string {
  return path.join(userRoot(personId), "accounting", "yimu");
}

export function ensureAccountingConfig(personId: string): string {
  readAccountingConfig(path.join(userRoot(personId), "config"));
  return path.join(userRoot(personId), "config", "yimu.json");
}

export function configureAccountingUser(personId: string, patch: Partial<AccountingConfig>): void {
  updateAccountingConfig(path.join(userRoot(personId), "config"), patch);
}

function unwrapPayload(value: unknown): Entity {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid Yimu response");
  const envelope = value as Entity;
  if (envelope.code !== undefined && envelope.code !== 0 && envelope.code !== 200) {
    throw new Error(`Yimu API error: ${String(envelope.code)}`);
  }
  const data = envelope.result ?? envelope.data ?? envelope;
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("Invalid Yimu payload");
  const payload = data as Entity;
  if (typeof payload.syncTime !== "number" && typeof payload.updateTime !== "number") {
    throw new Error("Yimu response has no sync cursor");
  }
  return payload;
}

function removeLegacyJson(root: string): void {
  for (const name of ["snapshot.json", "summary.json"]) {
    const file = path.join(root, name);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}

function markerTime(timestamp: number): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(new Date(timestamp));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

function accountingMarkerInput(bill: ReturnType<typeof readBillsForMarkers>[number], categoryNames: Record<string, string>) {
  const { billId, raw, timestamp } = bill;
  const categoryId = String(raw.childCategoryId ?? raw.parentCategoryId ?? "");
  let share: Entity = {};
  if (typeof raw.billShareInfo === "string") {
    try {
      const parsed = JSON.parse(raw.billShareInfo) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) share = parsed as Entity;
    } catch { /* 兼容非 JSON 的旧备注 */ }
  } else if (raw.billShareInfo && typeof raw.billShareInfo === "object" && !Array.isArray(raw.billShareInfo)) {
    share = raw.billShareInfo as Entity;
  }
  const category = String(share.childCategoryName ?? share.parentCategoryName ?? categoryNames[categoryId] ?? ACCOUNTING_MESSAGES.markerCategory);
  // 旧账本缺少部分支出分类映射，仅在展示时补足，不改变报表口径。
  const kind = bill.kind === "unknown" && ["居家生活", "健康医疗", "送礼人情"].includes(String(share.parentCategoryName))
    ? "expense" : bill.kind;
  const title = ACCOUNTING_MESSAGES.markerAmount(bill.cents, kind);
  const remark = typeof raw.remark === "string" && raw.remark.trim() ? raw.remark.trim() : "";
  const location = typeof raw.poiAddress === "string" && raw.poiAddress.trim()
    ? raw.poiAddress.trim() : typeof raw.totalAddress === "string" && raw.totalAddress.trim() ? raw.totalAddress.trim() : undefined;
  return {
    title,
    description: ACCOUNTING_MESSAGES.markerDescription(category, title, remark),
    ...(location ? { location: location.slice(0, 240) } : {}),
    sourceText: `yimu-bill:${billId}`,
    timeRules: [{ startAt: markerTime(timestamp), endAt: markerTime(timestamp) }],
    urgency: "宽松" as const,
  };
}

function syncAccountingMarkers(personId: string, db: ReturnType<typeof openAccountingDb>,
  categoryNames: Record<string, string>, previousIds?: ReadonlySet<string>): void {
  const bills = readBillsForMarkers(db);
  const markers = readMarkers(personId);
  const markerByBill = new Map<string, Marker>();
  for (const marker of markers) {
    const match = marker.sourceText?.match(/^yimu-bill:(.+)$/);
    if (match) markerByBill.set(match[1], marker);
  }
  const current = new Set(bills.map((bill) => bill.billId));
  for (const [billId, marker] of markerByBill) {
    if (!current.has(billId)) deleteMarker(personId, marker.id);
  }
  for (const bill of bills) {
    const input = accountingMarkerInput(bill, categoryNames);
    const old = markerByBill.get(bill.billId);
    if (!old) {
      // 只在有基线的云同步中为新增账单开启，迁移和重新建立的历史标记不补发。
      const proactiveChat = previousIds !== undefined && !previousIds.has(bill.billId);
      createMarker(personId, { ...input, proactiveChat }, nowLocal());
      continue;
    }
    // 保留显式关闭的开关，不为未变化的账单重写文件或通知调度器。
    if (old.title === input.title && old.description === input.description && old.location === input.location
        && JSON.stringify(old.timeRules) === JSON.stringify(input.timeRules)) continue;
    updateMarker(personId, old.id, { ...input, location: input.location ?? null });
  }
}

/** 将当前本地账本立即镜像为 Marker，不请求云端。 */
export function syncAccountingMarkersForUser(personId: string): number {
  const settings = readAccountingConfig(path.join(userRoot(personId), "config"));
  const db = openAccountingDb(accountingRoot(personId), settings.categoryTypes);
  try {
    syncAccountingMarkers(personId, db, settings.categoryNames);
    return readBillsForMarkers(db).length;
  } finally {
    db.close();
  }
}

async function fetchSnapshot(configRoot: string, settings: AccountingConfig, cursor: number): Promise<Entity> {
  const url = settings.baseUrl.replace(/\/$/, "") + "/updateTime/getUpdateDataPage/" +
    encodeURIComponent(settings.yimuUserId) + "/" + cursor;
  if (!settings.token) settings.token = await loginAndSaveToken(configRoot, settings);
  else {
    try { return unwrapPayload(await requestSync(url, settings.token)); }
    catch (error) {
      if (!(error instanceof YimuAuthenticationError)) throw error;
      settings.token = await loginAndSaveToken(configRoot, settings);
    }
  }
  return unwrapPayload(await requestSync(url, settings.token));
}

async function performFullSync(personId: string): Promise<boolean> {
  const configRoot = path.join(userRoot(personId), "config");
  const settings = readAccountingConfig(configRoot);
  if (!settings.enabled) return false;
  if (!settings.yimuUserId || (!settings.token && (!settings.email || !settings.password))) {
    throw new Error("Yimu credentials missing");
  }
  const root = accountingRoot(personId);
  const db = openAccountingDb(root, settings.categoryTypes);
  try {
    reclassifyBills(db, settings.categoryTypes);
    const payload = await fetchSnapshot(configRoot, settings, 0);
    const previousIds = getLastFullSyncAt(db) > 0
      ? new Set(db.prepare("SELECT bill_id FROM bills").all().map(row => String(row.bill_id))) : undefined;
    applyFullSyncPayload(db, payload, settings.categoryTypes);
    syncAccountingMarkers(personId, db, settings.categoryNames, previousIds);
    notifyDataChange(personId, "accounting");
    removeLegacyJson(root);
    logger.info("一木账单同步完成", { userId: personId, cursor: getSyncCursor(db), bills: countBills(db) });
    return true;
  } finally {
    db.close();
  }
}

/** 后台任务与工具调用复用同一用户正在执行的全量同步。 */
export function syncAccountingUser(personId: string): Promise<boolean> {
  const running = inFlight.get(personId);
  if (running) return running;
  const job = performFullSync(personId);
  inFlight.set(personId, job);
  void job.then(
    () => { if (inFlight.get(personId) === job) inFlight.delete(personId); },
    () => { if (inFlight.get(personId) === job) inFlight.delete(personId); },
  );
  return job;
}

/** 探测只读上次全量游标，不把稀疏增量写成全量快照。 */
async function checkBills(personId: string, settings: AccountingConfig, stopped: () => boolean) {
  if (inFlight.has(personId)) return;
  const db = openAccountingDb(accountingRoot(personId), settings.categoryTypes);
  let cursor: number;
  let due: boolean;
  try {
    cursor = getSyncCursor(db);
    due = Date.now() - getLastFullSyncAt(db) >= FULL_SYNC_INTERVAL_MS;
  } finally { db.close(); }
  if (!due && cursor > 0) {
    const delta = await fetchSnapshot(path.join(userRoot(personId), "config"), settings, cursor);
    if (delta.Bill !== undefined && !Array.isArray(delta.Bill)) throw new Error("Invalid Yimu Bill delta");
    if (!Array.isArray(delta.Bill) || !delta.Bill.length) return;
  }
  if (!stopped()) await syncAccountingUser(personId);
}

export function getAccountingReport(personId: string, options: ReportOptions): AccountingReport {
  const settings = readAccountingConfig(path.join(userRoot(personId), "config"));
  const root = accountingRoot(personId);
  const db = openAccountingDb(root, settings.categoryTypes);
  try {
    reclassifyBills(db, settings.categoryTypes);
    const report = queryAccountingReport(db, options);
    removeLegacyJson(root);
    return report;
  } finally {
    db.close();
  }
}

/** 交易标记的结构化字段取自 SQLite。只传业务字段，原始账单与云端 ID 留在插件内。 */
registerTransactionSource({
  maxChars: () => config.agent.maxToolResultChars,
  async load(personId, refresh) {
    const root = accountingRoot(personId);
    const synced = refresh && await syncAccountingUser(personId);
    if (!synced && !fs.existsSync(path.join(root, "yimu.sqlite"))) {
      return { sync: "disabled", transactions: new Map() };
    }
    const settings = readAccountingConfig(path.join(userRoot(personId), "config"));
    const db = openAccountingDb(root, settings.categoryTypes);
    try {
      reclassifyBills(db, settings.categoryTypes);
      const catalog = new Map(getCategoryCatalog(db, settings.categoryNames)
        .map(item => [`${item.parentCategoryId}/${item.categoryId}`, item]));
      const transactions = new Map(readBillsForMarkers(db).map(bill => {
        const category = catalog.get(`${bill.parentCategoryId}/${bill.categoryId}`);
        const remark = typeof bill.raw.remark === "string" ? bill.raw.remark.trim() : "";
        return [`yimu-bill:${bill.billId}`, {
          cents: bill.cents, direction: bill.kind, excluded: bill.excluded, remark,
          category: category?.fullName ?? null, parent: category?.parentName ?? null, child: category?.name ?? null,
        }];
      }));
      return { sync: synced ? "fresh" : settings.enabled ? "local" : "disabled", transactions };
    } finally {
      db.close();
    }
  },
});

export function startAccountingSync(): () => void {
  let stopped = false;
  let scanning = false;
  const retryAt = new Map<string, number>();
  const scan = async () => {
    if (stopped || scanning) return;
    scanning = true;
    try {
      for (const user of config.qq.users) {
        if (stopped) return;
        try {
          const settings = readAccountingConfig(path.join(userRoot(user.id), "config"));
          if (!settings.enabled) continue;
          const now = Date.now();
          if (now < (retryAt.get(user.id) ?? 0)) continue;
          await checkBills(user.id, settings, () => stopped);
          retryAt.delete(user.id);
        } catch (error) {
          retryAt.set(user.id, Date.now() + RETRY_INTERVAL_MS);
          logger.error("一木账单同步失败", { userId: user.id, error: String(error) });
        }
      }
    } finally {
      scanning = false;
    }
  };
  void scan();
  const timer = setInterval(() => { void scan(); }, config.accounting.checkIntervalMs);
  return () => { stopped = true; clearInterval(timer); };
}
