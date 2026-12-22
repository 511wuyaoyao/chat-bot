/**
 * 验证内部默认 Reminder 创建工具的幂等持久化，以及独立 Agent 工具的注册。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import "../src/tools";
import { toolRegistry } from "../src/agent/tool-registry";
import {
  clearReminderStoreForTest,
  createReminderTool,
  readReminders,
  setReminderStorageRootForTest,
} from "../src/tools/schedule_tools/reminder/output";

test.afterEach(() => clearReminderStoreForTest());

test("相同宿主重复调用只创建一个默认 Reminder", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-reminder-"));
  setReminderStorageRootForTest(root);

  const first = createReminderTool.execute({ ownerType: "task", ownerId: "tsk_1" }, "reminder-user");
  const firstReminder = readReminders("reminder-user")[0];
  const second = createReminderTool.execute({ ownerType: "task", ownerId: "tsk_1" }, "reminder-user");
  const secondReminder = readReminders("reminder-user")[0];

  assert.equal(first.success, true);
  assert.equal(second.success, true);
  assert.equal(firstReminder.id, secondReminder.id);
  assert.equal(readReminders("reminder-user").length, 1);
  const filePath = path.join(root, "reminder-user", "schedule", "reminder", "reminders.json");
  assert.equal(JSON.parse(fs.readFileSync(filePath, "utf-8")).schemaVersion, 1);
});

test("独立 Reminder CRUD 工具按需注册且不提供删除工具", () => {
  const names = toolRegistry.getDefinitions().map((definition) => definition.function.name);
  assert.equal(names.includes("create_reminder"), true);
  assert.equal(names.includes("get_reminders"), true);
  assert.equal(names.includes("update_reminder"), true);
  assert.equal(names.includes("delete_reminder"), false);
});
