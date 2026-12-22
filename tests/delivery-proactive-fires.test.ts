/**
 * 验证 Event/Task 到点主动对话的产出：新鲜度窗口、超窗静默、不重复发言、date-only 特例。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import "../src/tools";
import {
  clearDeliverySettingsForTest,
  clearDeliveryStoreForTest,
  listPendingDeliveries,
  setDeliverySettingsRootForTest,
  setDeliveryStorageRootForTest,
} from "../src/tools/schedule_tools/delivery/output";
import { clearEventStoreForTest, setEventStorageRootForTest } from "../src/tools/schedule_tools/event/output";
import { clearReminderStoreForTest, setReminderStorageRootForTest } from "../src/tools/schedule_tools/reminder/output";
import { clearMarkerStoreForTest, setMarkerStorageRootForTest } from "../src/tools/schedule_tools/marker/output";
import { clearTaskStoreForTest, createTask, setTaskStorageRootForTest, updateTask } from "../src/tools/schedule_tools/task/output";
import { runUserDeliveryScan } from "../src/tools/schedule_tools/scan-deliveries";

const USER = "proactive-scan-user";
const AT = "2026-10-01 08:00";
let root = "";

function useTempRoot(): string {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-proactive-scan-"));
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

test("窗口内到点：产出待发言事项，Task 截止后进入待确认", () => {
  useTempRoot();
  const task = createTask(USER, {
    title: "交房租",
    urgency: "优先",
    description: "提醒我转账",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" }],
  }, AT);

  const summary = runUserDeliveryScan(USER, "2026-10-15 12:00");

  assert.equal(summary.promoted, 1);
  assert.equal(summary.proactiveSuppressed, 0);
  assert.equal(summary.proactiveFires.length, 1);
  const fire = summary.proactiveFires[0];
  assert.equal(fire.ownerType, "task");
  assert.equal(fire.ownerId, task.id);
  assert.equal(fire.title, "交房租");
  assert.equal(fire.scheduledAt, "2026-10-15 11:50");
  assert.equal(fire.urgency, "优先");
  assert.equal(fire.description, "提醒我转账");

  const deliveries = listPendingDeliveries(USER, { deliveryType: "终极提醒" });
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].status, "已提交");
  assert.equal(deliveries[0].proactiveClaimedAt, "2026-10-15 12:00");
  assert.equal(fire.deliveryId, deliveries[0].id);
  assert.equal(fire.occurrenceId, deliveries[0].occurrenceId);
});

test("第二轮扫描不重复发言", () => {
  useTempRoot();
  createTask(USER, {
    title: "交房租",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" }],
  }, AT);

  assert.equal(runUserDeliveryScan(USER, "2026-10-15 12:00").proactiveFires.length, 1);
  const second = runUserDeliveryScan(USER, "2026-10-15 12:05");
  assert.equal(second.promoted, 0);
  assert.equal(second.proactiveFires.length, 0);
  assert.equal(second.proactiveSuppressed, 0);
});

test("超窗（含停机积压）静默推进：只计数不发言", () => {
  useTempRoot();
  createTask(USER, {
    title: "过期很久的",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 08:00", endAt: "2026-10-15 08:00" }],
  }, AT);

  const summary = runUserDeliveryScan(USER, "2026-10-15 12:00");

  assert.equal(summary.promoted, 1);
  assert.equal(summary.proactiveFires.length, 0);
  assert.equal(summary.proactiveSuppressed, 1);
  assert.equal(listPendingDeliveries(USER, { deliveryType: "终极提醒" })[0].status, "已提交");
});

test("date-only 实例当天任意一轮都发言", () => {
  useTempRoot();
  createTask(USER, {
    title: "还书",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15", endAt: "2026-10-15" }],
  }, AT);

  const summary = runUserDeliveryScan(USER, "2026-10-15 20:00");

  assert.equal(summary.proactiveFires.length, 1);
  assert.equal(summary.proactiveFires[0].scheduledAt, "2026-10-15");
  assert.equal(summary.proactiveSuppressed, 0);
  assert.equal(listPendingDeliveries(USER, { deliveryType: "终极提醒" })[0].status, "未提交");
  assert.equal(runUserDeliveryScan(USER, "2026-10-16 00:00").promoted, 1);
});

test("未开启 proactiveChat 仍按截止时间推进，但不发言", () => {
  useTempRoot();
  createTask(USER, {
    title: "没开开关",
    timeRules: [{ startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" }],
  }, AT);

  const summary = runUserDeliveryScan(USER, "2026-10-15 12:00");

  assert.equal(summary.promoted, 1);
  assert.equal(summary.proactiveFires.length, 0);
  assert.equal(summary.proactiveSuppressed, 0);
});

test("宿主已终结不发言", () => {
  useTempRoot();
  const task = createTask(USER, {
    title: "已完成的",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 11:50", endAt: "2026-10-15 11:50" }],
  }, AT);
  updateTask(USER, task.id, { status: "completed" }, AT);

  const summary = runUserDeliveryScan(USER, "2026-10-15 12:00");

  assert.equal(summary.promoted, 0);
  assert.equal(summary.proactiveFires.length, 0);
});
