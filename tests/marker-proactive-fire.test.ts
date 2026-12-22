/**
 * 验证 Marker 主动对话：到点触发一次、台账去重与裁剪、损坏台账按空处理、超窗与未开启不触发。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import "../src/tools";
import {
  clearMarkerStoreForTest,
  collectMarkerProactiveFires,
  createMarker,
  listFiredMarkerOccurrences,
  recordMarkerFires,
  setMarkerStorageRootForTest,
} from "../src/tools/schedule_tools/marker/output";

const USER = "proactive-marker-user";
const AT = "2026-10-01 08:00";
let root = "";

function useTempRoot(): string {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-marker-fire-"));
  setMarkerStorageRootForTest(root);
  return root;
}

function fireFilePath(): string {
  return path.join(root, USER, "schedule", "marker", "marker-fires.json");
}

function readFireFile(): { schemaVersion: number; fires: Array<{ occurrenceId: string; firedAt: string }> } {
  return JSON.parse(fs.readFileSync(fireFilePath(), "utf-8"));
}

test.afterEach(() => {
  clearMarkerStoreForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("窗口内到点：触发一次并写入台账", () => {
  useTempRoot();
  const marker = createMarker(USER, {
    title: "生日",
    description: "给妈妈打个电话",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" }],
  }, AT);

  const fires = collectMarkerProactiveFires(USER, "2026-10-15 12:00");

  assert.equal(fires.length, 1);
  assert.equal(fires[0].ownerType, "marker");
  assert.equal(fires[0].ownerId, marker.id);
  assert.equal(fires[0].title, "生日");
  assert.equal(fires[0].scheduledAt, "2026-10-15 11:50");
  assert.equal(fires[0].description, "给妈妈打个电话");
  assert.equal(listFiredMarkerOccurrences(USER).has(fires[0].occurrenceId), true);
  assert.equal(readFireFile().schemaVersion, 1);
  assert.equal(readFireFile().fires.length, 1);
});

test("再次扫描不重复触发", () => {
  useTempRoot();
  createMarker(USER, {
    title: "生日",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" }],
  }, AT);

  assert.equal(collectMarkerProactiveFires(USER, "2026-10-15 12:00").length, 1);
  assert.equal(collectMarkerProactiveFires(USER, "2026-10-15 12:05").length, 0);
});

test("带时刻的超窗不触发也不登记", () => {
  useTempRoot();
  createMarker(USER, {
    title: "早班车",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 08:00", endAt: "2026-10-15 08:00" }],
  }, AT);

  assert.equal(collectMarkerProactiveFires(USER, "2026-10-15 12:00").length, 0);
  assert.equal(listFiredMarkerOccurrences(USER).size, 0);
});

test("date-only 实例当天任意时刻触发", () => {
  useTempRoot();
  createMarker(USER, {
    title: "发薪日",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }],
  }, AT);

  const fires = collectMarkerProactiveFires(USER, "2026-10-15 20:00");

  assert.equal(fires.length, 1);
  assert.equal(fires[0].scheduledAt, "2026-10-15");
});

test("同窗两条规则只发最新一条，但两条都已登记", () => {
  useTempRoot();
  createMarker(USER, {
    title: "抢票",
    proactiveChat: true,
    timeRules: [
      { startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" },
      { startAt: "2026-10-15 11:55", endAt: "2026-10-15 11:55" },
    ],
  }, AT);

  const fires = collectMarkerProactiveFires(USER, "2026-10-15 12:00");

  assert.equal(fires.length, 1);
  assert.equal(fires[0].scheduledAt, "2026-10-15 11:55");
  assert.equal(listFiredMarkerOccurrences(USER).size, 2);
  assert.equal(listFiredMarkerOccurrences(USER).has(fires[0].occurrenceId), true);
  assert.equal(collectMarkerProactiveFires(USER, "2026-10-15 12:05").length, 0);
});

test("台账损坏视为空并重写修复", () => {
  useTempRoot();
  createMarker(USER, {
    title: "续费",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" }],
  }, AT);
  fs.mkdirSync(path.dirname(fireFilePath()), { recursive: true });
  fs.writeFileSync(fireFilePath(), "{ 不是 JSON", "utf-8");

  const fires = collectMarkerProactiveFires(USER, "2026-10-15 12:00");

  assert.equal(fires.length, 1);
  assert.equal(readFireFile().schemaVersion, 1);
  assert.equal(readFireFile().fires.length, 1);
});

test("未开启 proactiveChat 不触发也不登记", () => {
  useTempRoot();
  createMarker(USER, {
    title: "普通标记",
    timeRules: [{ startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" }],
  }, AT);

  assert.equal(collectMarkerProactiveFires(USER, "2026-10-15 12:00").length, 0);
  assert.equal(fs.existsSync(fireFilePath()), false);
});

test("两天前的记录在写入时被裁剪", () => {
  useTempRoot();
  recordMarkerFires(USER, ["marker:old:2026-10-13 08:00"], "2026-10-13 08:00");
  recordMarkerFires(USER, ["marker:new:2026-10-15 11:50"], "2026-10-15 12:00");

  const fired = listFiredMarkerOccurrences(USER);
  assert.equal(fired.has("marker:old:2026-10-13 08:00"), false);
  assert.equal(fired.has("marker:new:2026-10-15 11:50"), true);
  assert.equal(readFireFile().fires.length, 1);
});
