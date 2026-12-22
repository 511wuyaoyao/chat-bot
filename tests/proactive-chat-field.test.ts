/**
 * 验证 Event / Task / Marker 的主动对话开关：只在 true 时落盘、update 可关闭、非法类型报错。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import "../src/tools";
import { toolRegistry } from "../src/agent/tool-registry";
import { clearEventStoreForTest, createEvent, readEvents, setEventStorageRootForTest, updateEvent, updateEventTool, EventStoreError } from "../src/tools/schedule_tools/event/output";
import { clearMarkerStoreForTest, createMarker, readMarkers, setMarkerStorageRootForTest, updateMarker, MarkerStoreError } from "../src/tools/schedule_tools/marker/output";
import { clearTaskStoreForTest, createTask, readTasks, setTaskStorageRootForTest, updateTask, TaskStoreError } from "../src/tools/schedule_tools/task/output";
import { clearDeliveryStoreForTest, setDeliveryStorageRootForTest, setDeliverySettingsRootForTest, clearDeliverySettingsForTest } from "../src/tools/schedule_tools/delivery/output";
import { clearReminderStoreForTest, setReminderStorageRootForTest } from "../src/tools/schedule_tools/reminder/output";

const USER = "proactive-user";
const AT = "2026-10-01 08:00";
let root = "";

function useTempRoot(): string {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-proactive-chat-"));
  setEventStorageRootForTest(root);
  setTaskStorageRootForTest(root);
  setMarkerStorageRootForTest(root);
  setReminderStorageRootForTest(root);
  setDeliveryStorageRootForTest(root);
  setDeliverySettingsRootForTest(root);
  return root;
}

test.afterEach(() => {
  clearEventStoreForTest();
  clearTaskStoreForTest();
  clearMarkerStoreForTest();
  clearReminderStoreForTest();
  clearDeliveryStoreForTest();
  clearDeliverySettingsForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("create 只在开启时落 proactiveChat 字段", () => {
  useTempRoot();
  const on = createTask(USER, { title: "开着", proactiveChat: true, timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }] }, AT);
  const off = createTask(USER, { title: "关着", proactiveChat: false, timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }] }, AT);
  const absent = createTask(USER, { title: "没写", timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }] }, AT);

  assert.equal(on.proactiveChat, true);
  assert.equal("proactiveChat" in off, false);
  assert.equal("proactiveChat" in absent, false);

  const stored = readTasks(USER);
  assert.equal(stored.find((task) => task.id === on.id)?.proactiveChat, true);
  assert.equal("proactiveChat" in (stored.find((task) => task.id === off.id) as object), false);
});

test("update 可以开启与关闭主动对话（false / null 都清除字段）", () => {
  useTempRoot();
  const task = createTask(USER, { title: "默认关", timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }] }, AT);

  assert.equal(updateTask(USER, task.id, { proactiveChat: true }, AT).proactiveChat, true);
  assert.equal(readTasks(USER)[0].proactiveChat, true);

  assert.equal("proactiveChat" in updateTask(USER, task.id, { proactiveChat: false }, AT), false);
  assert.equal("proactiveChat" in readTasks(USER)[0], false);

  updateTask(USER, task.id, { proactiveChat: true }, AT);
  assert.equal("proactiveChat" in updateTask(USER, task.id, { proactiveChat: null }, AT), false);
});

test("非法类型被拒绝并给出专属错误码", () => {
  useTempRoot();
  const taskRule = [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }];

  assert.throws(
    () => createTask(USER, { title: "坏开关", proactiveChat: "yes", timeRules: taskRule }, AT),
    (error: unknown) => error instanceof TaskStoreError && error.code === "invalid_proactive_chat"
  );
  assert.throws(
    () => createEvent(USER, { title: "坏日程", proactiveChat: 1, timeRules: [{ ...taskRule[0], durationMinutes: 30 }] }, AT),
    (error: unknown) => error instanceof EventStoreError && error.code === "invalid_proactive_chat"
  );
  assert.throws(
    () => createMarker(USER, { title: "坏标记", proactiveChat: {}, timeRules: taskRule }, AT),
    (error: unknown) => error instanceof MarkerStoreError && error.code === "invalid_proactive_chat"
  );

  const marker = createMarker(USER, { title: "标记", timeRules: taskRule }, AT);
  assert.throws(
    () => updateMarker(USER, marker.id, { proactiveChat: "on" }, AT),
    (error: unknown) => error instanceof MarkerStoreError && error.code === "invalid_proactive_chat"
  );
});

test("事件与标记同样只在开启时落字段", () => {
  useTempRoot();
  const event = createEvent(USER, { title: "日程", proactiveChat: true, timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00", durationMinutes: 60 }] }, AT);
  const marker = createMarker(USER, { title: "标记", proactiveChat: true, timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }] }, AT);

  assert.equal(event.proactiveChat, true);
  assert.equal(marker.proactiveChat, true);
  assert.equal(readEvents(USER)[0].proactiveChat, true);
  assert.equal(readMarkers(USER)[0].proactiveChat, true);

  assert.equal(updateEvent(USER, event.id, { proactiveChat: false }, AT).proactiveChat, undefined);
  assert.equal(updateMarker(USER, marker.id, { proactiveChat: false }, AT).proactiveChat, undefined);
});

test("工具层接受该参数，非法取值返回中文文案", async () => {
  useTempRoot();
  const created = (await toolRegistry.execute("create_task", {
    title: "工具开的",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }],
  }, USER)) as { success: boolean; task: { id: string; proactiveChat?: boolean } };
  assert.equal(created.success, true);
  assert.equal(created.task.proactiveChat, true);

  const updated = (await toolRegistry.execute("update_task", { taskId: created.task.id, proactiveChat: false }, USER)) as { success: boolean; task: { proactiveChat?: boolean } };
  assert.equal(updated.success, true);
  assert.equal(updated.task.proactiveChat, undefined);

  const bad = (await toolRegistry.execute("create_task", {
    title: "坏的",
    proactiveChat: "yes",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }],
  }, USER)) as { success: boolean; error: string };
  assert.equal(bad.success, false);
  assert.equal(bad.error, "创建任务失败：主动对话开关只能是 true 或 false");
});

test("usageGuide 里写清了主动对话的口径", () => {
  const guides = toolRegistry.getUsageGuides();
  assert.ok(guides.some((guide) => guide.includes("proactiveChat 打开后，每个实例到点时助理会主动开口")));
  assert.ok(guides.some((guide) => guide.includes("proactiveChat 传 true 打开、传 false 或 null 关闭")));
});
