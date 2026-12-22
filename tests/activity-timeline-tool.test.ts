/**
 * 验证行为时间线把日程实例与健康观测分开返回，并正确处理跨日和缺失数据。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import "../src/tools";
import { getMainTools } from "../src/agent/agents/main-agent/output";
import { getExecTools } from "../src/agent/agents/exec-agent/output";
import { clearEventStoreForTest, createEvent, setEventStorageRootForTest } from "../src/tools/schedule_tools/event/output";
import { clearDeliveryStoreForTest, createDeliveries, setDeliveryStorageRootForTest, setUltimateDeliveryCompletion } from "../src/tools/schedule_tools/delivery/output";
import { getActivityTimelineTool } from "../src/tools/health_tools/output";
import { readHealthTimeline } from "../src/tools/health_tools/health-store";
import { parseQueryRange, readScheduleTimeline } from "../src/tools/health_tools/timeline";

const USER_ID = "health-event-fixture";
const RANGE = parseQueryRange({ date: "2026-10-16" })!;

test.afterEach(() => clearEventStoreForTest());

test("日程作为列表返回，工具描述要求 Agent 结合观测自行推断", async (t) => {
  assert.ok(getMainTools().some((tool) => tool.function.name === "get_activity_timeline"));
  assert.ok(getExecTools().some((tool) => tool.function.name === "get_activity_timeline"));
  const root = fs.mkdtempSync(path.join(process.cwd(), "data", "qqbot-health-event-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  setEventStorageRootForTest(root);
  const event = createEvent(USER_ID, {
    title: "下午项目会议",
    timeRules: [{ startAt: "2026-10-16 14:00", endAt: "2026-10-16 14:00", durationMinutes: 90 }],
  }, "2026-10-15 12:00:00");

  const items = readScheduleTimeline(USER_ID, RANGE);
  assert.deepEqual(items.map((item) => ({ id: item.id, start: item.start, end: item.end })), [
    { id: event.id, start: "2026-10-16 14:00", end: "2026-10-16 15:30" },
  ]);

  const result = await getActivityTimelineTool.execute({ date: "2026-10-16" }, USER_ID) as {
    success: boolean; schedules: unknown[]; observations: unknown[]; health: { status: string };
  };
  assert.equal(result.success, true);
  assert.equal(result.schedules.length, 1);
  assert.deepEqual(result.observations, []);
  assert.equal(result.health.status, "unconfigured");
  assert.match(getActivityTimelineTool.definition.function.description, /结合两份列表推断用户每个时段可能在做什么/);
  assert.match(getActivityTimelineTool.definition.function.description, /不能直接认定用户久坐/);
});

test("SQLite 镜像中的跨午夜睡眠、运动和分钟步数转换成观测列表", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-health-db-"));
  const configDir = path.join(root, USER_ID, "config");
  fs.mkdirSync(configDir, { recursive: true });
  const dbPath = path.join(root, USER_ID, "health", "mihealth", "mihealth.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE dedup (family TEXT, key TEXT, ts INTEGER, value TEXT)");
  db.exec("CREATE TABLE sync_state (updated_at INTEGER)");
  const insert = db.prepare("INSERT INTO dedup (family, key, ts, value) VALUES (?, ?, ?, ?)");
  const seconds = (time: string) => Math.floor(new Date(time).getTime() / 1000);
  insert.run("fitness", "sleep", seconds("2026-10-16T07:00:00+08:00"), JSON.stringify({
    bedtime: seconds("2026-10-15T23:00:00+08:00"),
    device_wake_up_time: seconds("2026-10-16T07:00:00+08:00"),
  }));
  insert.run("sport", "running", seconds("2026-10-16T10:00:00+08:00"), JSON.stringify({
    start_time: seconds("2026-10-16T10:00:00+08:00"), duration: 3600, distance: 5000,
  }));
  insert.run("fitness", "steps", seconds("2026-10-16T10:05:00+08:00"), JSON.stringify({ steps: 70 }));
  insert.run("fitness", "steps", seconds("2026-10-16T10:06:00+08:00"), JSON.stringify({ steps: 80 }));
  insert.run("fitness", "valid_stand", seconds("2026-10-16T10:00:00+08:00"), JSON.stringify({
    start_time: seconds("2026-10-16T10:00:00+08:00"), end_time: seconds("2026-10-16T11:00:00+08:00"),
  }));
  db.prepare("INSERT INTO sync_state (updated_at) VALUES (?)").run(Date.parse("2026-10-16T11:00:00+08:00"));
  db.close();
  fs.writeFileSync(path.join(configDir, "mihealth.json"), JSON.stringify({ account: "fixture", password: "fixture" }), "utf8");

  const health = readHealthTimeline(USER_ID, RANGE, root);
  assert.equal(health.status, "ready");
  assert.deepEqual(health.observations.map((item) => item.type), ["sleep", "stand_hour", "steps_window", "workout"]);
  assert.deepEqual(health.observations[0], {
    type: "sleep", start: "2026-10-15 23:00", end: "2026-10-16 07:00", source: "mi_fitness", evidence: {},
  });
  assert.deepEqual(health.observations[1].evidence, { goalMet: true });
  assert.deepEqual(health.observations[2].evidence, { steps: 150, sampleCount: 2 });
  assert.equal(health.syncedAt, "2026-10-16T03:00:00.000Z");
});

test("非法时间段不会查询，空健康配置不会误报久坐", async () => {
  const week = parseQueryRange({ from: "2026-10-16 08:00", to: "2026-10-23 08:00" });
  assert.ok(week);
  assert.equal(week.endMs - week.startMs, 7 * 86_400_000);
  assert.equal(parseQueryRange({ from: "2026-10-16 08:00", to: "2026-10-23 08:01" }), null);
  assert.equal(parseQueryRange({ date: "2026-02-31" }), null);
  const result = await getActivityTimelineTool.execute({ date: "2026-02-31" }, USER_ID) as { success: boolean };
  assert.equal(result.success, false);
  const health = readHealthTimeline(USER_ID, RANGE, path.join(os.tmpdir(), "missing-health-root"));
  assert.equal(health.status, "unconfigured");
  assert.deepEqual(health.observations, []);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-health-empty-"));
  const configDir = path.join(root, USER_ID, "config");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, "mihealth.json"), '{"account":"","password":""}', "utf8");
  assert.equal(readHealthTimeline(USER_ID, RANGE, root).status, "unconfigured");
});


test("跨月校准仅移动该次日程，保留时长和计划时间", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "timeline-calendar-"));
  setEventStorageRootForTest(root);
  setDeliveryStorageRootForTest(root);
  t.after(() => {
    clearDeliveryStoreForTest();
    fs.rmSync(root, { recursive: true, force: true });
  });
  // 超出时间线的跨日回看窗口，必须从另一个月的归档补回该次实例。
  const scheduledAt = "2026-10-20 13:00";
  const event = createEvent(USER_ID, {
    title: "训练",
    timeRules: [scheduledAt, "2026-11-01 13:00"].map(startAt => ({ startAt, endAt: startAt, durationMinutes: 45 })),
  }, "2026-10-19 10:00");
  const [delivery] = createDeliveries(USER_ID, [{
    ownerType: "event", ownerId: event.id, reminderId: "rmd_evt_1", occurrenceId: `event:${event.id}:${scheduledAt}`,
    scheduledAt, deliveryType: "终极提醒",
  }], "2026-10-19 10:00");
  setUltimateDeliveryCompletion(USER_ID, delivery.id, true, "2026-11-01 18:00",
    { actualAt: "2026-11-01 17:00", timeAccuracy: "exact" });
  const day = (date: string) => readScheduleTimeline(USER_ID, parseQueryRange({ date })!);
  assert.deepEqual(day("2026-10-20"), []);
  const items = day("2026-11-01");
  assert.deepEqual(items.map(i => i.start), ["2026-11-01 13:00", "2026-11-01 17:00"]);
  assert.equal(items[1].end, "2026-11-01 17:45");
  assert.equal(items[1].scheduledAt, scheduledAt);
  assert.equal(items[1].timeAccuracy, "exact");
});
