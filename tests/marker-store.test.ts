/**
 * 验证 Marker 的创建校验、领域字段边界和原子 JSON 持久化。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  clearMarkerStoreForTest,
  createMarker,
  readMarkers,
  setMarkerStorageRootForTest,
} from "../src/tools/schedule_tools/marker/output";

const USER_ID = "marker-store-user";
const AT = "2026-09-17 10:00";

function setupRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-marker-"));
  setMarkerStorageRootForTest(root);
  return root;
}

function markerFilePath(root: string): string {
  return path.join(root, USER_ID, "schedule", "marker", "markers.json");
}

test.afterEach(() => {
  clearMarkerStoreForTest();
});

test("创建 Marker 并写入用户 schedule/marker/markers.json", () => {
  const root = setupRoot();
  const marker = createMarker(USER_ID, {
    title: " 《某本书》发售 ",
    description: " 精装版 ",
    sourceText: " 10月15号这本书发售 ",
    location: " 线上 ",
    timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }],
  }, AT);

  assert.match(marker.id, /^mkr_[0-9a-f-]{36}$/);

  const stored = JSON.parse(fs.readFileSync(markerFilePath(root), "utf-8"));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].title, "《某本书》发售");
  assert.equal(stored[0].description, "精装版");
  assert.equal(stored[0].sourceText, "10月15号这本书发售");
  assert.equal(stored[0].location, "线上");
  assert.equal(stored[0].urgency, "正常");
  assert.equal(stored[0].createdAt, AT);
  assert.equal(stored[0].updatedAt, AT);
});

test("Marker 不要求 durationMinutes，且不写入 status 或 durationMinutes", () => {
  const root = setupRoot();
  createMarker(USER_ID, {
    title: "电影上映",
    timeRules: [{ startAt: "2026-10-01", endAt: "2026-10-01" }],
  }, AT);

  const [stored] = JSON.parse(fs.readFileSync(markerFilePath(root), "utf-8"));
  assert.equal("status" in stored, false);
  assert.equal("durationMinutes" in stored.timeRules[0], false);
  assert.deepEqual(stored.timeRules, [{ startAt: "2026-10-01", endAt: "2026-10-01" }]);
});

test("每年重复的标记保留 RRULE 与排除日期", () => {
  setupRoot();
  createMarker(USER_ID, {
    title: "生日",
    urgency: "优先",
    timeRules: [
      { startAt: "1990-03-08", endAt: "2035-03-08", rrule: "freq=yearly", excludeDates: ["2026-03-08"] },
    ],
  }, AT);

  const [marker] = readMarkers(USER_ID);
  assert.equal(marker.urgency, "优先");
  assert.equal(marker.timeRules[0].rrule, "FREQ=YEARLY");
  assert.deepEqual(marker.timeRules[0].excludeDates, ["2026-03-08"]);
});

test("多条规则同时保留", () => {
  setupRoot();
  createMarker(USER_ID, {
    title: "两次开票",
    timeRules: [
      { startAt: "2026-10-01 12:00", endAt: "2026-10-01 12:00" },
      { startAt: "2026-10-02 20:00", endAt: "2026-10-02 20:00" },
    ],
  }, AT);

  const [marker] = readMarkers(USER_ID);
  assert.equal(marker.timeRules.length, 2);
});

test("拒绝空标题", () => {
  const root = setupRoot();
  assert.throws(
    () => createMarker(USER_ID, { title: "   ", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT),
    (error: { code?: string }) => error.code === "invalid_title"
  );
  assert.equal(fs.existsSync(markerFilePath(root)), false);
});

test("拒绝空的规则列表", () => {
  const root = setupRoot();
  assert.throws(
    () => createMarker(USER_ID, { title: "没有规则", timeRules: [] }, AT),
    (error: { code?: string }) => error.code === "time_rules_required"
  );
  assert.equal(fs.existsSync(markerFilePath(root)), false);
});

test("拒绝规则终点早于规则起点", () => {
  const root = setupRoot();
  assert.throws(
    () => createMarker(USER_ID, { title: "错误标记", timeRules: [{ startAt: "2026-10-15 18:00", endAt: "2026-10-15 16:00" }] }, AT),
    (error: { code?: string }) => error.code === "invalid_time_order"
  );
  assert.equal(fs.existsSync(markerFilePath(root)), false);
});

test("拒绝日期与日期时间混用", () => {
  const root = setupRoot();
  assert.throws(
    () => createMarker(USER_ID, { title: "混用", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15 16:00" }] }, AT),
    (error: { code?: string }) => error.code === "inconsistent_time_format"
  );
  assert.equal(fs.existsSync(markerFilePath(root)), false);
});

test("拒绝未知的紧急程度", () => {
  const root = setupRoot();
  assert.throws(
    () => createMarker(USER_ID, { title: "错误级别", urgency: "非常着急", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT),
    (error: { code?: string }) => error.code === "invalid_urgency"
  );
  assert.equal(fs.existsSync(markerFilePath(root)), false);
});

test("拒绝缺少 FREQ 的 RRULE", () => {
  const root = setupRoot();
  assert.throws(
    () => createMarker(USER_ID, { title: "错误规则", timeRules: [{ startAt: "2026-10-15", endAt: "2030-10-15", rrule: "BYDAY=MO" }] }, AT),
    (error: { code?: string }) => error.code === "invalid_rrule"
  );
  assert.equal(fs.existsSync(markerFilePath(root)), false);
});

test("拒绝重复的排除日期", () => {
  const root = setupRoot();
  assert.throws(
    () => createMarker(USER_ID, {
      title: "重复排除",
      timeRules: [{ startAt: "2026-10-15", endAt: "2030-10-15", rrule: "FREQ=YEARLY", excludeDates: ["2027-10-15", "2027-10-15"] }],
    }, AT),
    (error: { code?: string }) => error.code === "duplicate_exclude_date"
  );
  assert.equal(fs.existsSync(markerFilePath(root)), false);
});

test("拒绝越界的 userId", () => {
  setupRoot();
  assert.throws(
    () => createMarker("../escape", { title: "越界", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT),
    (error: { code?: string }) => error.code === "invalid_user_id"
  );
});

test("同一用户多次创建追加到同一文件", () => {
  const root = setupRoot();
  createMarker(USER_ID, { title: "第一条", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT);
  createMarker(USER_ID, { title: "第二条", timeRules: [{ startAt: "2026-10-16", endAt: "2026-10-16" }] }, AT);

  const stored = JSON.parse(fs.readFileSync(markerFilePath(root), "utf-8"));
  assert.equal(stored.length, 2);
  assert.deepEqual(stored.map((m: { title: string }) => m.title), ["第一条", "第二条"]);
});

test("不同用户的 Marker 相互隔离", () => {
  const root = setupRoot();
  createMarker(USER_ID, { title: "我的", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT);
  createMarker("other-user", { title: "别人的", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT);

  assert.deepEqual(readMarkers(USER_ID).map((m) => m.title), ["我的"]);
  assert.deepEqual(readMarkers("other-user").map((m) => m.title), ["别人的"]);
  assert.equal(fs.existsSync(path.join(root, USER_ID, "schedule", "marker", "markers.json")), true);
  assert.equal(fs.existsSync(path.join(root, "other-user", "schedule", "marker", "markers.json")), true);
});

test("损坏的 markers.json 会返回读取失败且不会被空数据覆盖", () => {
  const root = setupRoot();
  const filePath = markerFilePath(root);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "{broken", "utf-8");

  assert.throws(
    () => createMarker(USER_ID, { title: "不会写入", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT),
    (error: { code?: string }) => error.code === "read_failed"
  );
  assert.equal(fs.readFileSync(filePath, "utf-8"), "{broken");
});

test("不使用内存缓存，每次都读取磁盘最新内容", () => {
  const root = setupRoot();
  createMarker(USER_ID, { title: "首次", timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT);

  const filePath = markerFilePath(root);
  const stored = JSON.parse(fs.readFileSync(filePath, "utf-8"));
  stored.push({ ...stored[0], id: "mkr_外部写入", title: "外部" });
  fs.writeFileSync(filePath, JSON.stringify(stored, null, 2), "utf-8");

  assert.deepEqual(readMarkers(USER_ID).map((m) => m.title), ["首次", "外部"]);
});
