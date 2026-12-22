/**
 * 验证 Event/Task 明确完成后，终极提醒全部完成且扫描器停止补齐新实例。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createEvent, clearEventStoreForTest, setEventStorageRootForTest, updateEvent, updateEventTool } from "../src/tools/schedule_tools/event/output";
import { createTask, clearTaskStoreForTest, setTaskStorageRootForTest, updateTaskTool } from "../src/tools/schedule_tools/task/output";
import {
  cancelDeliveries,
  clearDeliverySettingsForTest,
  clearDeliveryStoreForTest,
  getUltimateDeliveries,
  listPendingDeliveries,
  setDeliverySettingsRootForTest,
  setDeliveryStorageRootForTest,
  syncUltimateDeliveriesForOwner,
  updateDeliveryStatus,
} from "../src/tools/schedule_tools/delivery/output";
import { clearReminderStoreForTest, setReminderStorageRootForTest } from "../src/tools/schedule_tools/reminder/output";
import { runUserDeliveryScan } from "../src/tools/schedule_tools/scan-deliveries";

const USER = "owner-completion-user";
let root = "";

function setup(): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-owner-completion-"));
  setEventStorageRootForTest(root);
  setTaskStorageRootForTest(root);
  setDeliveryStorageRootForTest(root);
  setDeliverySettingsRootForTest(root);
  setReminderStorageRootForTest(root);
}

test.afterEach(() => {
  clearEventStoreForTest();
  clearTaskStoreForTest();
  clearDeliveryStoreForTest();
  clearDeliverySettingsForTest();
  clearReminderStoreForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("update_event 完成已提交、未提交和已取消交付，后续不再续杯", async () => {
  setup();
  const event = createEvent(USER, {
    title: "项目交流",
    timeRules: [{ startAt: "2026-10-19 09:30", endAt: "2026-10-21 09:30", durationMinutes: 60, rrule: "FREQ=DAILY" }],
  }, "2026-10-18 12:00");
  syncUltimateDeliveriesForOwner(USER, { ownerType: "event", ownerId: event.id, timeRules: event.timeRules }, {
    now: "2026-10-19 09:30", windowDays: 3,
  });
  const before = listPendingDeliveries(USER, { ownerId: event.id });
  assert.equal(before.length, 3);
  updateDeliveryStatus(USER, before[0].id, "已提交", "2026-10-19 09:30");
  cancelDeliveries(USER, [before[1].id], "2026-10-19 09:31");

  const result = await updateEventTool.execute({ eventId: event.id, status: "completed" }, USER) as { success: boolean };
  assert.equal(result.success, true);
  assert.equal(listPendingDeliveries(USER, { ownerId: event.id }).length, 0);
  const completed = getUltimateDeliveries(USER, "2026-10-19", "2026-10-21")
    .filter((delivery) => delivery.ownerId === event.id);
  assert.equal(completed.length, 3);
  assert.ok(completed.every((delivery) => delivery.status === "已完成" && delivery.completedAt));
  assert.ok(completed.every((delivery) => !delivery.cancelledAt));

  const scan = runUserDeliveryScan(USER, "2026-10-22 12:00", { windowDays: 3 });
  assert.equal(scan.created, 0);
  assert.equal(scan.backfilled, 0);
  assert.equal(listPendingDeliveries(USER, { ownerId: event.id }).length, 0);
});

test("update_task 完成所有已生成交付并停止周期任务续杯", async () => {
  setup();
  const task = createTask(USER, {
    title: "交材料",
    timeRules: [{ startAt: "2026-10-19 09:00", endAt: "2026-11-30 09:00", rrule: "FREQ=DAILY" }],
  }, "2026-10-18 12:00");
  syncUltimateDeliveriesForOwner(USER, { ownerType: "task", ownerId: task.id, timeRules: task.timeRules }, {
    now: "2026-10-19 09:00", windowDays: 1,
  });
  assert.equal(listPendingDeliveries(USER, { ownerId: task.id }).length, 2);

  const result = await updateTaskTool.execute({ taskId: task.id, status: "completed" }, USER) as { success: boolean };
  assert.equal(result.success, true);
  assert.equal(listPendingDeliveries(USER, { ownerId: task.id }).length, 0);
  assert.ok(getUltimateDeliveries(USER, "2026-10-19", "2026-10-20")
    .filter((delivery) => delivery.ownerId === task.id)
    .every((delivery) => delivery.status === "已完成"));

  const later = runUserDeliveryScan(USER, "2026-11-01 12:00", { windowDays: 2 });
  assert.equal(later.created, 0);
  assert.equal(later.backfilled, 0);
  assert.equal(listPendingDeliveries(USER, { ownerId: task.id }).length, 0);
});

test("扫描器补偿绕过 Agent 写路径的已完成宿主", () => {
  setup();
  const event = createEvent(USER, {
    title: "旧日程",
    timeRules: [{ startAt: "2026-10-19 09:30", endAt: "2026-10-19 09:30", durationMinutes: 60 }],
  }, "2026-10-18 12:00");
  syncUltimateDeliveriesForOwner(USER, { ownerType: "event", ownerId: event.id, timeRules: event.timeRules }, {
    now: "2026-10-19 09:30", windowDays: 1,
  });
  const delivery = listPendingDeliveries(USER, { ownerId: event.id })[0];
  cancelDeliveries(USER, [delivery.id], "2026-10-19 09:31");
  updateEvent(USER, event.id, { status: "completed" }, "2026-10-19 09:32");

  const summary = runUserDeliveryScan(USER, "2026-10-19 09:33", { windowDays: 1 });
  assert.equal(summary.created, 0);
  const [repaired] = getUltimateDeliveries(USER, "2026-10-19", "2026-10-19")
    .filter((item) => item.ownerId === event.id);
  assert.equal(repaired.status, "已完成");
  assert.equal(repaired.completedAt, "2026-10-19 09:32");
  assert.equal(repaired.cancelledAt, undefined);
});
