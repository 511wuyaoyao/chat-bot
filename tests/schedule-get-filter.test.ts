/**
 * 验证三类日程 get 工具的默认状态、显式状态、实际重复实例日期与无效区间处理。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createEvent, getEventsTool, setEventStorageRootForTest, clearEventStoreForTest, updateEvent } from "../src/tools/schedule_tools/event/output";
import { createTask, getTasksTool, setTaskStorageRootForTest, clearTaskStoreForTest, updateTask } from "../src/tools/schedule_tools/task/output";
import { createMarker, getMarkersTool, setMarkerStorageRootForTest, clearMarkerStoreForTest } from "../src/tools/schedule_tools/marker/output";
import { todayStr, shiftDateKey } from "../src/utils/time-utils";

const USER = "schedule-query-user";
let root = "";

function setup(): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-query-"));
  setEventStorageRootForTest(root);
  setTaskStorageRootForTest(root);
  setMarkerStorageRootForTest(root);
}

test.afterEach(() => {
  clearEventStoreForTest();
  clearTaskStoreForTest();
  clearMarkerStoreForTest();
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("Event 和 Task 默认只读未完成，日期区间按实际重复实例匹配", async () => {
  setup();
  const recurring = createEvent(USER, {
    title: "每周一会议",
    timeRules: [{ startAt: "2026-10-05 10:00", endAt: "2026-10-31 10:00", durationMinutes: 60, rrule: "FREQ=WEEKLY;BYDAY=MO" }],
  });
  const done = createEvent(USER, {
    title: "已完成会议",
    timeRules: [{ startAt: "2026-10-12 10:00", endAt: "2026-10-12 10:00", durationMinutes: 60 }],
  });
  updateEvent(USER, done.id, { status: "completed" });
  const task = createTask(USER, {
    title: "每周一任务",
    timeRules: [{ startAt: "2026-10-05 09:00", endAt: "2026-10-31 09:00", rrule: "FREQ=WEEKLY;BYDAY=MO" }],
  });
  const doneTask = createTask(USER, {
    title: "完成任务",
    timeRules: [{ startAt: "2026-10-12 09:00", endAt: "2026-10-12 09:00" }],
  });
  updateTask(USER, doneTask.id, { status: "completed" });

  const events = await getEventsTool.execute({}, USER) as { events: Array<{ id: string }> };
  const tasks = await getTasksTool.execute({}, USER) as { tasks: Array<{ id: string }> };
  assert.deepEqual(events.events.map((item) => item.id), [recurring.id]);
  assert.deepEqual(tasks.tasks.map((item) => item.id), [task.id]);

  const onTuesday = { fromDate: "2026-10-13", toDate: "2026-10-13" };
  assert.deepEqual((await getEventsTool.execute(onTuesday, USER) as { events: unknown[] }).events, []);
  assert.deepEqual((await getTasksTool.execute(onTuesday, USER) as { tasks: unknown[] }).tasks, []);
  const onMonday = { fromDate: "2026-10-12", toDate: "2026-10-12" };
  assert.equal((await getEventsTool.execute(onMonday, USER) as { events: unknown[] }).events.length, 1);
  assert.equal((await getTasksTool.execute(onMonday, USER) as { tasks: unknown[] }).tasks.length, 1);
  assert.equal((await getEventsTool.execute({ ...onMonday, status: "completed" }, USER) as { events: unknown[] }).events.length, 1);
  assert.equal((await getTasksTool.execute({ ...onMonday, status: "completed" }, USER) as { tasks: unknown[] }).tasks.length, 1);
});

test("Marker 默认只读未来或今天；过去和全部需显式指定", async () => {
  setup();
  const today = todayStr();
  const yesterday = shiftDateKey(today, -1);
  const tomorrow = shiftDateKey(today, 1);
  const past = createMarker(USER, { title: "过去", timeRules: [{ startAt: yesterday, endAt: yesterday }] });
  const current = createMarker(USER, { title: "今天", timeRules: [{ startAt: today, endAt: today }] });
  const future = createMarker(USER, { title: "未来", timeRules: [{ startAt: tomorrow, endAt: tomorrow }] });

  const upcoming = await getMarkersTool.execute({}, USER) as { markers: Array<{ id: string }> };
  assert.deepEqual(upcoming.markers.map((item) => item.id), [current.id, future.id]);
  const historical = await getMarkersTool.execute({ status: "past" }, USER) as { markers: Array<{ id: string }> };
  assert.deepEqual(historical.markers.map((item) => item.id), [past.id]);
  const all = await getMarkersTool.execute({ status: "all" }, USER) as { markers: Array<{ id: string }> };
  assert.deepEqual(all.markers.map((item) => item.id), [past.id, current.id, future.id]);
  const yesterdayRange = { fromDate: yesterday, toDate: yesterday };
  assert.deepEqual((await getMarkersTool.execute(yesterdayRange, USER) as { markers: unknown[] }).markers, []);
  assert.equal((await getMarkersTool.execute({ ...yesterdayRange, status: "past" }, USER) as { markers: unknown[] }).markers.length, 1);
});

test("重复 Marker 可以分别命中过去和未来，排除日不命中", async () => {
  setup();
  const today = todayStr();
  const yesterday = shiftDateKey(today, -1);
  const tomorrow = shiftDateKey(today, 1);
  const marker = createMarker(USER, {
    title: "每日标记",
    timeRules: [{ startAt: yesterday, endAt: tomorrow, rrule: "FREQ=DAILY", excludeDates: [today] }],
  });
  const past = await getMarkersTool.execute({ status: "past" }, USER) as { markers: Array<{ id: string }> };
  const upcoming = await getMarkersTool.execute({}, USER) as { markers: Array<{ id: string }> };
  assert.deepEqual(past.markers.map((item) => item.id), [marker.id]);
  assert.deepEqual(upcoming.markers.map((item) => item.id), [marker.id]);
  assert.deepEqual((await getMarkersTool.execute({ status: "all", fromDate: today, toDate: today }, USER) as { markers: unknown[] }).markers, []);
});

test("三个查询拒绝无效日期区间和状态", async () => {
  setup();
  for (const tool of [getEventsTool, getTasksTool, getMarkersTool]) {
    assert.equal((await tool.execute({ fromDate: "2026-10-12" }, USER) as { success: boolean }).success, false);
    assert.equal((await tool.execute({ fromDate: "2026-02-30", toDate: "2026-03-01" }, USER) as { success: boolean }).success, false);
    assert.equal((await tool.execute({ fromDate: "2026-10-13", toDate: "2026-10-12" }, USER) as { success: boolean }).success, false);
    assert.equal((await tool.execute({ status: "unknown" }, USER) as { success: boolean }).success, false);
  }
});
