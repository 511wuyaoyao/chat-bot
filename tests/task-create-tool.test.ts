/**
 * 验证 create_task 同时持久化 Task 与对应默认 Reminder。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  clearReminderStoreForTest,
  readReminders,
  setReminderStorageRootForTest,
} from "../src/tools/schedule_tools/reminder/output";
import {
  clearTaskStoreForTest,
  createTaskTool,
  readTasks,
  setTaskStorageRootForTest,
} from "../src/tools/schedule_tools/task/output";
import {
  clearDeliverySettingsForTest,
  clearDeliveryStoreForTest,
  setDeliverySettingsRootForTest,
  setDeliveryStorageRootForTest,
} from "../src/tools/schedule_tools/delivery/output";

const USER_ID = "task-tool-user";

test.afterEach(() => {
  clearTaskStoreForTest();
  clearReminderStoreForTest();
  clearDeliveryStoreForTest();
  clearDeliverySettingsForTest();
});

test("创建 Task 时自动创建低耦合默认 Reminder", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-task-"));
  setTaskStorageRootForTest(root);
  setReminderStorageRootForTest(root);
  setDeliveryStorageRootForTest(root);
  setDeliverySettingsRootForTest(root);

  const result = await createTaskTool.execute({
    title: "提交课程作业",
    urgency: "优先",
    timeRules: [{ startAt: "2026-10-08 23:00", endAt: "2026-10-08 23:00" }],
  }, USER_ID) as { success: boolean; task: { id: string } };

  assert.equal(result.success, true);
  assert.equal(readTasks(USER_ID)[0].status, "pending");
  assert.deepEqual(
    readReminders(USER_ID).map(({ ownerType, ownerId, reminderType }) => ({ ownerType, ownerId, reminderType })),
    [{ ownerType: "task", ownerId: result.task.id, reminderType: "default" }]
  );
});
