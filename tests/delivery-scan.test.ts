/**
 * 验证每用户交付扫描：窗口补齐、到期提交、历史回填、单文件损坏容错与终态宿主取消。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  clearDeliverySettingsForTest,
  clearDeliveryStoreForTest,
  listPendingDeliveries,
  setDeliverySettingsRootForTest,
  setDeliveryStorageRootForTest,
  setUltimateDeliveryCompletion,
  updateDeliveryStatus,
} from "../src/tools/schedule_tools/delivery/output";
import { runUserDeliveryScan } from "../src/tools/schedule_tools/scan-deliveries";
import { clearEventStoreForTest, createEvent, readEvents, setEventStorageRootForTest } from "../src/tools/schedule_tools/event/output";
import { clearReminderStoreForTest, setReminderStorageRootForTest } from "../src/tools/schedule_tools/reminder/output";
import { clearTaskStoreForTest, createTask, readTasks, setTaskStorageRootForTest } from "../src/tools/schedule_tools/task/output";

const USER = "10001";
const NOW = "2026-10-15 12:00";
const CREATED_AT = "2026-10-01 08:00";

let root = "";

function useTempRoot(): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-delivery-scan-"));
  setDeliveryStorageRootForTest(root);
  setDeliverySettingsRootForTest(root);
  setReminderStorageRootForTest(root);
  setEventStorageRootForTest(root);
  setTaskStorageRootForTest(root);
}

function userFile(...segments: string[]): string {
  return path.join(root, USER, "schedule", ...segments);
}

test.afterEach(() => {
  clearDeliveryStoreForTest();
  clearDeliverySettingsForTest();
  clearReminderStoreForTest();
  clearEventStoreForTest();
  clearTaskStoreForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("扫描按 Task 截止时间与 Event 结束时间提交逾期项", () => {
  useTempRoot();
  createTask(USER, { title: "交作业", timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }] }, CREATED_AT);
  createTask(USER, { title: "买票", timeRules: [{ startAt: "2026-10-16 09:00", endAt: "2026-10-16 09:00" }] }, CREATED_AT);
  createEvent(USER, {
    title: "周会",
    timeRules: [{ startAt: "2026-10-15 14:00", endAt: "2026-10-15 14:00", durationMinutes: 110 }],
  }, CREATED_AT);

  const summary = runUserDeliveryScan(USER, NOW);

  assert.equal(summary.owners, 3);
  assert.equal(summary.created, 3);
  assert.equal(summary.promoted, 1);
  assert.equal(summary.failedOwners, 0);
  assert.deepEqual(summary.desktopFires, []);
  const dueTask = runUserDeliveryScan(USER, "2026-10-15 09:01").desktopFires;
  assert.equal(dueTask.length, 1);
  assert.equal(dueTask[0].title, "交作业");
  assert.equal(runUserDeliveryScan(USER, "2026-10-15 14:01").desktopFires[0]?.title, "周会");
  assert.deepEqual(runUserDeliveryScan(USER, "2026-10-15 14:03").desktopFires, []);

  const pending = listPendingDeliveries(USER);
  const bySchedule = new Map(pending.map((delivery) => [delivery.scheduledAt, delivery]));
  assert.equal(bySchedule.get("2026-10-15 09:00")?.status, "已提交");
  assert.equal(bySchedule.get("2026-10-16 09:00")?.status, "未提交");
  assert.equal(bySchedule.get("2026-10-15 14:00")?.status, "未提交");
  assert.equal(bySchedule.get("2026-10-15 09:00")?.submittedAt, NOW);
  assert.equal(runUserDeliveryScan(USER, "2026-10-15 15:49").promoted, 0);
  assert.equal(runUserDeliveryScan(USER, "2026-10-15 15:50").promoted, 1);
  assert.equal(runUserDeliveryScan(USER, "2026-10-15 15:51").promoted, 0);
  assert.equal(listPendingDeliveries(USER).find((delivery) => delivery.scheduledAt === "2026-10-15 14:00")?.status, "已提交");
  const nextDay = runUserDeliveryScan(USER, "2026-10-16 00:00");
  assert.equal(nextDay.promoted, 0);
});

test("单个文件损坏只跳过该类型，另一类型照常扫描", () => {
  useTempRoot();
  createTask(USER, { title: "买票", timeRules: [{ startAt: "2026-10-16 09:00", endAt: "2026-10-16 09:00" }] }, CREATED_AT);
  fs.mkdirSync(path.dirname(userFile("event", "events.json")), { recursive: true });
  fs.writeFileSync(userFile("event", "events.json"), "{ not json", "utf-8");

  const summary = runUserDeliveryScan(USER, NOW);

  assert.equal(summary.owners, 1);
  assert.equal(summary.created, 1);
  assert.equal(listPendingDeliveries(USER).length, 1);
});

test("最近逾期早于滑动窗口的宿主会被历史补齐，且不重复补", () => {
  useTempRoot();
  createTask(USER, { title: "旧任务", timeRules: [{ startAt: "2026-08-01 09:00", endAt: "2026-08-01 09:00" }] }, CREATED_AT);

  const summary = runUserDeliveryScan(USER, NOW);

  assert.equal(summary.created, 0);
  assert.equal(summary.backfilled, 1);
  assert.equal(summary.promoted, 1);
  const pending = listPendingDeliveries(USER);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].scheduledAt, "2026-08-01 09:00");
  assert.equal(pending[0].status, "已提交");
  assert.equal(pending[0].occurrenceId, `task:${pending[0].ownerId}:2026-08-01 09:00`);

  const again = runUserDeliveryScan(USER, NOW);
  assert.equal(again.backfilled, 0);
  assert.equal(again.created, 0);
  assert.equal(listPendingDeliveries(USER).length, 1);
});

test("宿主进入终态后未结束的交付被取消，终态宿主不再生成新交付", () => {
  useTempRoot();
  createTask(USER, {
    title: "要取消的任务",
    timeRules: [
      { startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" },
      { startAt: "2026-10-20 09:00", endAt: "2026-10-20 09:00" },
    ],
  }, CREATED_AT);

  const firstScan = runUserDeliveryScan(USER, NOW);
  assert.equal(firstScan.created, 2);
  assert.equal(listPendingDeliveries(USER).length, 2);

  const taskPath = userFile("task", "tasks.json");
  const tasks = JSON.parse(fs.readFileSync(taskPath, "utf-8")) as Array<{ status: string }>;
  tasks[0].status = "cancelled";
  fs.writeFileSync(taskPath, `${JSON.stringify(tasks, null, 2)}\n`, "utf-8");

  const summary = runUserDeliveryScan(USER, NOW);

  assert.equal(summary.cancelled, 2);
  assert.equal(summary.created, 0);
  assert.equal(listPendingDeliveries(USER).length, 0);
});

test("扫描会修复终极交付已完成但一次性 Task 仍为 pending 的旧数据", () => {
  useTempRoot();
  const task = createTask(USER, {
    title: "旧任务",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }],
  }, CREATED_AT);
  runUserDeliveryScan(USER, NOW);
  const delivery = listPendingDeliveries(USER, { ownerId: task.id })[0];
  setUltimateDeliveryCompletion(USER, delivery.id, true, NOW);
  assert.equal(readTasks(USER)[0].status, "pending");

  runUserDeliveryScan(USER, NOW);
  assert.equal(readTasks(USER)[0].status, "completed");
  assert.equal(listPendingDeliveries(USER, { ownerId: task.id }).length, 0);
});

test("扫描会修复终极交付已完成但一次性 Event 仍为 confirmed 的旧数据", () => {
  useTempRoot();
  const event = createEvent(USER, {
    title: "旧日程",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00", durationMinutes: 60 }],
  }, CREATED_AT);
  runUserDeliveryScan(USER, NOW);
  const delivery = listPendingDeliveries(USER, { ownerType: "event", ownerId: event.id })[0];
  setUltimateDeliveryCompletion(USER, delivery.id, true, NOW);
  assert.equal(readEvents(USER)[0].status, "confirmed");

  runUserDeliveryScan(USER, NOW);
  assert.equal(readEvents(USER)[0].status, "completed");
  assert.equal(listPendingDeliveries(USER, { ownerType: "event", ownerId: event.id }).length, 0);
});

test("旧规则在截止时间前过早提交的交付恢复未提交，到点后再进入逾期", () => {
  useTempRoot();
  const task = createTask(USER, {
    title: "今天的任务",
    proactiveChat: true,
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }],
  }, CREATED_AT);
  runUserDeliveryScan(USER, "2026-10-15 08:00");
  const id = listPendingDeliveries(USER, { ownerId: task.id })[0].id;
  updateDeliveryStatus(USER, id, "已提交", "2026-10-15 09:00");

  const today = runUserDeliveryScan(USER, "2026-10-15 08:30");
  assert.equal(today.promoted, 0);
  assert.equal(today.proactiveFires.length, 0);
  const deferred = listPendingDeliveries(USER, { ownerId: task.id })[0];
  assert.equal(deferred.status, "未提交");
  assert.equal(deferred.submittedAt, undefined);
  assert.equal(deferred.proactiveClaimedAt, "2026-10-15 09:00");

  const afterDeadline = runUserDeliveryScan(USER, "2026-10-15 09:01");
  assert.equal(afterDeadline.promoted, 1);
  assert.equal(listPendingDeliveries(USER, { ownerId: task.id })[0].status, "已提交");
});
