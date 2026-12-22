/**
 * 验证 Reminder Agent 工具、默认关联原位升级与宿主删除级联。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import "../src/tools";
import { toolRegistry } from "../src/agent/tool-registry";
import { createTask, deleteTask, clearTaskStoreForTest, setTaskStorageRootForTest } from "../src/tools/schedule_tools/task/output";
import { createEvent, deleteEvent, clearEventStoreForTest, setEventStorageRootForTest } from "../src/tools/schedule_tools/event/output";
import { createReminder, createConfiguredReminder, readReminders, clearReminderStoreForTest, setReminderStorageRootForTest } from "../src/tools/schedule_tools/reminder/output";
import { clearDeliveryStoreForTest, setDeliveryStorageRootForTest, syncUltimateDeliveriesForOwner } from "../src/tools/schedule_tools/delivery/output";
import { nowLocal } from "../src/utils/time-utils";

const USER = "reminder-crud-test";
let root = "";

function useWorkspaceRoot(): void {
  const base = path.resolve(process.cwd(), "tests", ".tmp-reminder-crud");
  root = path.join(base, randomUUID());
  fs.mkdirSync(root, { recursive: true });
  setTaskStorageRootForTest(root);
  setEventStorageRootForTest(root);
  setReminderStorageRootForTest(root);
  setDeliveryStorageRootForTest(root);
}

test.afterEach(() => {
  clearTaskStoreForTest();
  clearEventStoreForTest();
  clearReminderStoreForTest();
  clearDeliveryStoreForTest();
  const base = path.resolve(process.cwd(), "tests", ".tmp-reminder-crud");
  if (root && path.relative(base, root) && !path.relative(base, root).startsWith("..") && fs.existsSync(root)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
  root = "";
});

test("创建工具升级默认 Reminder，查询与修改保持同一 ID", async () => {
  useWorkspaceRoot();
  const task = createTask(USER, { title: "交报告", timeRules: [{ startAt: "2026-11-20 10:00", endAt: "2026-11-20 10:00" }] });
  const original = createReminder(USER, { ownerType: "task", ownerId: task.id });
  const hidden = await toolRegistry.execute("get_reminders", { reminderId: original.id }, USER) as { reminders: unknown[] };
  assert.deepEqual(hidden.reminders, []);
  const created = await toolRegistry.execute("create_reminder", {
    ownerType: "task", ownerId: task.id, focus: "交报告",
    models: [
      { type: "progress_checkin", targetIntervalDays: 7, flexDays: 2, escalationFactor: 0.5, urgencyMultiplier: 1 },
      { type: "deadline_delivery", attentionWindowDays: 3, urgencyMultiplier: 1.2 },
    ],
  }, USER) as { success: boolean; reminder: { id: string; models: unknown[] } };
  assert.equal(created.success, true);
  assert.equal(created.reminder.id, original.id);
  assert.equal(created.reminder.models.length, 2);
  const listed = await toolRegistry.execute("get_reminders", { ownerId: task.id }, USER) as { reminders: Array<{ id: string }> };
  assert.deepEqual(listed.reminders.map((item) => item.id), [original.id]);
  const updated = await toolRegistry.execute("update_reminder", {
    reminderId: original.id, enabled: false,
  }, USER) as { success: boolean; reminder: { id: string; enabled: boolean; revision: number } };
  assert.equal(updated.success, true);
  assert.equal(updated.reminder.enabled, false);
  assert.equal(updated.reminder.revision, 2);
  assert.equal(readReminders(USER).length, 1);
  deleteTask(USER, task.id);
  assert.deepEqual(readReminders(USER), []);
});

test("Top-N 查询记录展示并降低同一实例下一轮的排序分", async () => {
  useWorkspaceRoot();
  const due = nowLocal(new Date(Date.now() + 2 * 86_400_000));
  const task = createTask(USER, { title: "交未来报告", timeRules: [{ startAt: due, endAt: due }] });
  const reminder = createConfiguredReminder(USER, { ownerType: "task", ownerId: task.id,
    focus: "交付报告", models: [{ type: "deadline_delivery", attentionWindowDays: 3, urgencyMultiplier: 1 }] });
  const past = nowLocal(new Date(Date.now() - 86_400_000));
  const overdue = createTask(USER, { title: "过期报告", timeRules: [{ startAt: past, endAt: past }] });
  createConfiguredReminder(USER, { ownerType: "task", ownerId: overdue.id, focus: "过期报告",
    models: [{ type: "deadline_delivery", attentionWindowDays: 3, urgencyMultiplier: 1 }] });
  syncUltimateDeliveriesForOwner(USER, { ownerType: "task", ownerId: task.id, timeRules: task.timeRules });
  const first = await toolRegistry.execute("get_top_reminders", { n: 1 }, USER) as {
    success: boolean; items: Array<{ reminderId: string; score: number }> };
  assert.equal(first.success, true);
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].reminderId, reminder.data.id);
  const second = await toolRegistry.execute("get_top_reminders", { n: 1 }, USER) as typeof first;
  assert.equal(second.success, true);
  assert.ok(second.items[0].score < first.items[0].score);
  const state = readReminders(USER).find((item) => item.id === reminder.data.id);
  assert.equal(state?.reminderType === "configured" && state.rankingState?.shownCount, 2);
  const invalid = await toolRegistry.execute("get_top_reminders", { n: 6 }, USER) as { success: boolean };
  assert.equal(invalid.success, false);
});

test("长期任务未生成终极 Delivery 时仍可凭进展模型进入候选", async () => {
  useWorkspaceRoot();
  const due = nowLocal(new Date(Date.now() + 90 * 86_400_000));
  const task = createTask(USER, { title: "长期项目", timeRules: [{ startAt: due, endAt: due }] });
  const oldAnchor = nowLocal(new Date(Date.now() - 8 * 86_400_000));
  createConfiguredReminder(USER, { ownerType: "task", ownerId: task.id, focus: "项目进展",
    models: [{ type: "progress_checkin", targetIntervalDays: 7, flexDays: 2,
      escalationFactor: 0.5, urgencyMultiplier: 1 }] }, oldAnchor);
  const result = await toolRegistry.execute("get_top_reminders", { n: 1 }, USER) as {
    success: boolean; items: Array<{ ownerId: string }> };
  assert.equal(result.success, true);
  assert.equal(result.items[0]?.ownerId, task.id);
});

test("拒绝无宿主及 Event 的截止交付模型；Event 删除清理默认 Reminder", async () => {
  useWorkspaceRoot();
  const missing = await toolRegistry.execute("create_reminder", {
    ownerType: "task", ownerId: "absent", focus: "不存在",
    models: [{ type: "deadline_delivery", attentionWindowDays: 1, urgencyMultiplier: 1 }],
  }, USER) as { success: boolean };
  assert.equal(missing.success, false);
  const event = createEvent(USER, { title: "会议", timeRules: [{ startAt: "2026-11-20 10:00", endAt: "2026-11-20 10:00", durationMinutes: 60 }] });
  const invalid = await toolRegistry.execute("create_reminder", {
    ownerType: "event", ownerId: event.id, focus: "会议",
    models: [{ type: "deadline_delivery", attentionWindowDays: 1, urgencyMultiplier: 1 }],
  }, USER) as { success: boolean };
  assert.equal(invalid.success, false);
  createReminder(USER, { ownerType: "event", ownerId: event.id });
  deleteEvent(USER, event.id);
  assert.deepEqual(readReminders(USER), []);
  assert.equal(toolRegistry.getDefinitions().some((item) => item.function.name === "delete_reminder"), false);
});

test("按宿主精确标题定点查询，并保留同名结果", async () => {
  useWorkspaceRoot();
  const title = "每周复盘";
  const firstTask = createTask(USER, { title, timeRules: [{ startAt: "2026-11-20 10:00", endAt: "2026-11-20 10:00" }] });
  const secondTask = createTask(USER, { title, timeRules: [{ startAt: "2026-11-21 10:00", endAt: "2026-11-21 10:00" }] });
  const event = createEvent(USER, { title, timeRules: [{ startAt: "2026-11-22 10:00", endAt: "2026-11-22 10:00", durationMinutes: 60 }] });
  const configure = (ownerType: "task" | "event", ownerId: string) => createConfiguredReminder(USER, {
    ownerType, ownerId, focus: title,
    models: [{ type: "progress_checkin", targetIntervalDays: 7, flexDays: 2, escalationFactor: 0.5, urgencyMultiplier: 1 }],
  });
  const first = configure("task", firstTask.id).toJSON();
  const second = configure("task", secondTask.id).toJSON();
  const third = configure("event", event.id).toJSON();
  const unimportantTask = createTask(USER, { title: "随手记", timeRules: [{ startAt: "2026-11-23 10:00", endAt: "2026-11-23 10:00" }] });
  const internal = createReminder(USER, { ownerType: "task", ownerId: unimportantTask.id });

  const query = async (args: Record<string, unknown>) => toolRegistry.execute("get_reminders", args, USER) as Promise<{
    success: boolean; reminders: Array<{ id: string }>;
  }>;
  const sameTitle = await query({ ownerTitle: title });
  assert.equal(sameTitle.success, true);
  assert.deepEqual(new Set(sameTitle.reminders.map((item) => item.id)), new Set([first.id, second.id, third.id]));
  const tasks = await query({ ownerTitle: title, ownerType: "task" });
  assert.deepEqual(new Set(tasks.reminders.map((item) => item.id)), new Set([first.id, second.id]));
  const one = await query({ ownerTitle: title, ownerId: firstTask.id });
  assert.deepEqual(one.reminders.map((item) => item.id), [first.id]);
  assert.deepEqual((await query({ ownerTitle: "不存在" })).reminders, []);
  assert.equal((await query({})).reminders.length, 3);
  assert.deepEqual((await query({ reminderId: internal.id })).reminders, []);
  const invalid = await query({ ownerTitle: "  " });
  assert.equal(invalid.success, false);
});
