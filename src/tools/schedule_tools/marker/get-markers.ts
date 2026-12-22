/**
 * 统一查询普通标记和交易标记，按匹配实例筛选，汇总在分页前完成。
 */
import { GET_MARKERS_DEFINITION } from "../../../prompt/tools/schedule/output";
import type { ToolHandler } from "../../../agent/tool-registry";
import { MARKER_MESSAGES, SCHEDULE_QUERY_MESSAGES } from "../../../messages";
import { nowLocal } from "../../../utils/time-utils";
import { firstMarkerOccurrence, parseDateRange } from "../query";
import { isTransactionMarker, MarkerStoreError, readMarkers } from "./marker-store";
import type { Marker } from "./types";

type Transaction = {
  cents: number;
  direction: "income" | "expense" | "unknown";
  category: string | null;
  parent: string | null;
  child: string | null;
  excluded: boolean;
  remark: string;
};
type TransactionSource = {
  maxChars(): number;
  load(userId: string, refresh: boolean): Promise<{
    sync: "fresh" | "local" | "disabled";
    transactions: ReadonlyMap<string, Transaction>;
  }>;
};
type Match = { marker: Marker; time: string; transaction?: Transaction };
let source: TransactionSource | undefined;

/** 由账本插件注入，普通标记查询无需访问一木。 */
export function registerTransactionSource(provider: TransactionSource): void {
  source = provider;
}

function matchesText(value: string | null | undefined, query: string): boolean {
  return !query || !!value?.toLowerCase().includes(query);
}

function detail({ marker, time, transaction }: Match) {
  if (!transaction) return { ...marker, type: "normal", occurredAt: time };
  const { cents, category, direction, remark, excluded } = transaction;
  return {
    type: "transaction", id: marker.id, title: marker.title, occurredAt: time,
    location: marker.location ?? null, amount: cents / 100, currency: "CNY",
    category, direction, remark, excluded,
  };
}

function summarize(rows: Match[], groupBy: string) {
  const empty = () => ({ income: 0, expense: 0, unknown: 0, count: 0 });
  type Totals = ReturnType<typeof empty>;
  const totals = empty();
  const groups = new Map<string | null, Totals>();
  const asYuan = (t: Totals) => ({
    income: t.income / 100, expense: t.expense / 100, unknown: t.unknown / 100, count: t.count,
  });
  let excludedCount = 0;
  for (const { marker, time, transaction: tx } of rows) {
    if (!tx) continue;
    if (tx.excluded) { excludedCount++; continue; }
    const key = groupBy === "day" ? time.slice(0, 10) : groupBy === "month" ? time.slice(0, 7)
      : groupBy === "location" ? marker.location ?? null : tx.category;
    const group = groups.get(key) ?? empty();
    groups.set(key, group);
    for (const sum of [totals, group]) {
      sum[tx.direction] += tx.cents;
      sum.count++;
    }
  }
  const entries = [...groups].map(([key, value]) => ({ key, ...asYuan(value) }));
  entries.sort((a, b) => (groupBy === "category" || groupBy === "location" ? b.expense - a.expense : 0)
    || (a.key ?? "").localeCompare(b.key ?? ""));
  return { totals: asYuan(totals), excludedCount, groupBy, currency: "CNY", groups: entries };
}

/** 预留游标，避免 Agent 的工具结果字符上限截断 JSON。 */
function page<T>(items: T[], key: "markers" | "groups", meta: object, offset: number, limit: number) {
  if (offset && offset >= items.length) return { success: false, error: MARKER_MESSAGES.invalidCursor };
  const budget = source?.maxChars() ?? Infinity;
  const result = (end: number) => ({
    success: true, ...meta, total: items.length, nextCursor: end < items.length ? String(end) : null,
    [key]: items.slice(offset, end),
  });
  let end = Math.min(items.length, offset + limit);
  while (end > offset && JSON.stringify(result(end)).length > budget) end--;
  if (end === offset && offset < items.length) return { success: false, error: MARKER_MESSAGES.itemTooLarge };
  return result(end);
}

export const getMarkersTool: ToolHandler = {
  definition: GET_MARKERS_DEFINITION,
  async execute(args: Record<string, unknown>, userId: string) {
    const invalid = { success: false, error: MARKER_MESSAGES.invalidQuery };
    const { type = "all", mode = "detail", sortBy = "time", groupBy = "category", limit = 10 } = args;
    const summary = mode === "summary";
    const transactionOnly = summary || type === "transaction" || sortBy === "amount" ||
      ["category", "remark", "direction", "minAmount", "maxAmount"].some(k => args[k] !== undefined);
    const range = parseDateRange(args);
    if (range === "invalid") return { success: false, error: SCHEDULE_QUERY_MESSAGES.invalidRange };
    const { status = transactionOnly || args.type === "all" || range || args.keyword || args.location ? "all" : "upcoming" } = args;
    const { order = status === "upcoming" && sortBy === "time" ? "asc" : "desc" } = args;
    if (status !== "all" && status !== "past" && status !== "upcoming") {
      return { success: false, error: SCHEDULE_QUERY_MESSAGES.invalidStatus };
    }
    if (Object.keys(args).some(k => !Object.hasOwn(GET_MARKERS_DEFINITION.function.parameters.properties, k)) ||
        (type !== "all" && type !== "normal" && type !== "transaction") ||
        (!summary && mode !== "detail") || (order !== "asc" && order !== "desc") ||
        (sortBy !== "time" && sortBy !== "amount") ||
        (typeof groupBy !== "string" || !["day", "month", "category", "location"].includes(groupBy)) ||
        (args.direction !== undefined && args.direction !== "income" && args.direction !== "expense") ||
        typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
        (args.cursor !== undefined && (typeof args.cursor !== "string" || !/^[1-9]\d*$/.test(args.cursor))) ||
        ["keyword", "location", "category", "remark"].some(k => args[k] !== undefined &&
          (typeof args[k] !== "string" || !args[k].trim()))) return invalid;
    if ((transactionOnly && type === "normal") || (!summary && args.groupBy !== undefined) ||
        (summary && (args.sortBy !== undefined || args.order !== undefined))) {
      return { success: false, error: MARKER_MESSAGES.transactionOnly };
    }
    const { minAmount = 0, maxAmount = Number.MAX_SAFE_INTEGER / 100 } = args;
    if (typeof minAmount !== "number" || typeof maxAmount !== "number" || minAmount < 0 || maxAmount < minAmount ||
        !Number.isFinite(maxAmount) || !Number.isFinite(minAmount)) return invalid;
    const keyword = String(args.keyword ?? "").trim().toLowerCase();
    const location = String(args.location ?? "").trim().toLowerCase();
    const remark = String(args.remark ?? "").trim().toLowerCase();
    const category = String(args.category ?? "").trim();
    const offset = Number(args.cursor ?? 0);
    try {
      let bills = transactionOnly ? await source?.load(userId, !offset) : undefined;
      const now = nowLocal();
      const rows: Match[] = [];
      for (const marker of readMarkers(userId)) {
        const isBill = isTransactionMarker(marker);
        if ((isBill && type === "normal") || (!isBill && transactionOnly)) continue;
        if (!matchesText(marker.location, location)) continue;
        const time = firstMarkerOccurrence(marker.timeRules, status, now, range);
        if (!time) continue;
        if (isBill && !bills) bills = await source?.load(userId, false);
        const tx = isBill ? bills?.transactions.get(marker.sourceText!) : undefined;
        if (isBill && !tx) return { success: false, error: MARKER_MESSAGES.transactionUnavailable };
        if (tx && ((args.direction && args.direction !== tx.direction) ||
            (category && ![tx.category, tx.parent, tx.child].includes(category)) ||
            !matchesText(tx.remark, remark) || Math.abs(tx.cents) / 100 < minAmount ||
            Math.abs(tx.cents) / 100 > maxAmount)) continue;
        if (keyword && ![marker.title, marker.description, marker.location, tx?.remark, tx?.category]
          .some(value => matchesText(value, keyword))) continue;
        rows.push({ marker, time, transaction: tx });
      }
      if (transactionOnly && !bills) return { success: false, error: MARKER_MESSAGES.transactionUnavailable };
      const meta = { mode, sync: bills?.sync };
      if (summary) {
        const { groups, ...stats } = summarize(rows, groupBy);
        return page(groups, "groups", { ...meta, ...stats }, offset, limit);
      }
      rows.sort((a, b) => (order === "asc" ? 1 : -1) *
        ((sortBy === "amount" ? Math.abs(a.transaction!.cents) - Math.abs(b.transaction!.cents) : 0)
          || a.time.localeCompare(b.time)) || a.marker.id.localeCompare(b.marker.id));
      return page(rows.map(detail), "markers", meta, offset, limit);
    } catch (error) {
      if (!(error instanceof MarkerStoreError)) return { success: false, error: MARKER_MESSAGES.transactionUnavailable };
      return { success: false, error: error.code === "invalid_user_id" ? MARKER_MESSAGES.getInvalidUser : MARKER_MESSAGES.getReadFailed };
    }
  },
};
