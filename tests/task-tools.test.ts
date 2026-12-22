/**
 * 验证 Task 的读取、修改与删除工具：局部更新、清空可选字段、整体替换规则、非法状态与 not found。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import "../src/tools";
import { toolRegistry } from "../src/agent/tool-registry";
import {
  clearTaskStoreForTest,
  createTask,
  setTaskStorageRootForTest,
} from "../src/tools/schedule_tools/task/output";
import { clearReminderStoreForTest, setReminderStorageRootForTest } from "../src/tools/schedule_tools/reminder/output";
import { clearDeliverySettingsForTest, clearDeliveryStoreForTest, setDeliverySettingsRootForTest, setDeliveryStorageRootForTest } from "../src/tools/schedule_tools/delivery/output";

const USER = "10001";
const CREATED_AT = "2026-10-01 08:00";
let root = "";

function useTempRoot(): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-task-tools-"));
  setTaskStorageRootForTest(root);
  setReminderStorageRootForTest(root);
  setDeliveryStorageRootForTest(root);
  setDeliverySettingsRootForTest(root);
}

async function run(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await toolRegistry.execute(name, args, USER)) as Record<string, unknown>;
}

test.afterEach(() => {
  clearTaskStoreForTest();
  clearReminderStoreForTest();
  clearDeliveryStoreForTest();
  clearDeliverySettingsForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("get_tasks 默认返回待处理任务且不展开规则", async () => {
  useTempRoot();
  createTask(USER, { title: "交作业", timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }] }, CREATED_AT);
  const result = await run("get_tasks", {});
  assert.equal(result.success, true);
  const tasks = result.tasks as Array<{ title: string; status: string }>;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, "交作业");
  assert.equal(tasks[0].status, "pending");
});

test("update_task 局部更新、清空可选字段并整体替换规则", async () => {
  useTempRoot();
  const task = createTask(USER, {
    title: "交作业",
    description: "第一章",
    location: "线上",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }],
  }, CREATED_AT);

  const updated = await run("update_task", {
    taskId: task.id,
    title: "交实验报告",
    description: null,
    status: "completed",
    timeRules: [{ startAt: "2026-11-01 09:00", endAt: "2026-11-01 09:00" }],
  });

  assert.equal(updated.success, true);
  const result = updated.task as {
    title: string;
    description?: string;
    location?: string;
    status: string;
    timeRules: Array<{ startAt: string }>;
  };
  assert.equal(result.title, "交实验报告");
  assert.equal(result.description, undefined);
  assert.equal(result.location, "线上");
  assert.equal(result.status, "completed");
  assert.equal(result.timeRules.length, 1);
  assert.equal(result.timeRules[0].startAt, "2026-11-01 09:00");
});

test("update_task 拒绝非法状态、空修改和非法 ID", async () => {
  useTempRoot();
  const task = createTask(USER, { title: "买票", timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }] }, CREATED_AT);

  const badStatus = await run("update_task", { taskId: task.id, status: "done" });
  assert.equal(badStatus.success, false);
  assert.match(String(badStatus.error), /状态只能是 pending、completed 或 cancelled/);

  const noChanges = await run("update_task", { taskId: task.id });
  assert.equal(noChanges.success, false);
  assert.match(String(noChanges.error), /至少需要提供一个可修改字段/);

  const missing = await run("update_task", { taskId: "tsk_missing", title: "改个名" });
  assert.equal(missing.success, false);
  assert.match(String(missing.error), /找不到任务 tsk_missing/);
});

test("delete_task 物理删除并回显 ID，找不到时报错", async () => {
  useTempRoot();
  const task = createTask(USER, { title: "买票", timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }] }, CREATED_AT);

  const removed = await run("delete_task", { taskId: task.id });
  assert.equal(removed.success, true);
  assert.equal(removed.taskId, task.id);
  assert.equal(((await run("get_tasks", {})).tasks as unknown[]).length, 0);

  const again = await run("delete_task", { taskId: task.id });
  assert.equal(again.success, false);
  assert.match(String(again.error), /找不到任务/);
});

test("update_task 的 usageGuide 覆盖关键约束", () => {
  const text = toolRegistry.getUsageGuides().find((guide) => guide.startsWith("update_task 任务修改说明"));
  assert.ok(text);
  assert.match(text, /未提供的字段保持原值/);
  assert.match(text, /整体替换/);
  assert.match(text, /status 改为 cancelled/);
});
