/**
 * 验证 update_event 与 delete_event 的修改语义、错误边界和 JSON 持久化。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  clearEventStoreForTest,
  createEvent,
  deleteEventTool,
  readEvents,
  setEventStorageRootForTest,
  updateEventTool,
} from "../src/tools/schedule_tools/event/output";
import {
  clearDeliverySettingsForTest,
  clearDeliveryStoreForTest,
  setDeliverySettingsRootForTest,
  setDeliveryStorageRootForTest,
} from "../src/tools/schedule_tools/delivery/output";
import { clearReminderStoreForTest, setReminderStorageRootForTest } from "../src/tools/schedule_tools/reminder/output";

const USER_ID = "event-mutation-user";
const CREATED_AT = "2026-09-20 10:00:00";
const testRoots = new Set<string>();

function setupRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-event-mutation-"));
  testRoots.add(root);
  setEventStorageRootForTest(root);
  setReminderStorageRootForTest(root);
  setDeliveryStorageRootForTest(root);
  setDeliverySettingsRootForTest(root);
  return root;
}

function createFixture() {
  return createEvent(USER_ID, {
    title: "项目会议",
    description: "原说明",
    sourceText: "周一下午开会",
    location: "一号会议室",
    urgency: "正常",
    timeRules: [
      { startAt: "2026-09-21 16:00", endAt: "2026-09-21 16:00", durationMinutes: 60 },
    ],
  }, CREATED_AT);
}

test.afterEach(() => {
  clearEventStoreForTest();
  clearReminderStoreForTest();
  clearDeliveryStoreForTest();
  clearDeliverySettingsForTest();
  for (const root of testRoots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
  testRoots.clear();
});

test("修改工具明确使用局部更新和完整规则替换语义", () => {
  const guide = updateEventTool.usageGuide ?? "";
  assert.match(guide, /未提供的字段保持原值/);
  assert.match(guide, /timeRules 只要提供就会整体替换/);
  assert.match(guide, /status 改为 cancelled/);
  assert.match(deleteEventTool.usageGuide ?? "", /不会只删除某一次重复实例/);
});

test("局部修改 Event，清除可选字段并保留创建来源", async () => {
  const root = setupRoot();
  const original = createFixture();

  const result = await updateEventTool.execute({
    eventId: original.id,
    title: " 项目复盘会 ",
    description: null,
    location: "   ",
    urgency: "优先",
    status: "completed",
    timeRules: [
      {
        startAt: "2026-09-22 15:00",
        endAt: "2026-10-31 23:59",
        durationMinutes: 90,
        rrule: "freq=weekly;byday=tu",
      },
    ],
  }, USER_ID) as { success: boolean; event: { id: string } };

  assert.equal(result.success, true);
  assert.equal(result.event.id, original.id);
  const [stored] = readEvents(USER_ID);
  assert.equal(stored.title, "项目复盘会");
  assert.equal(stored.description, undefined);
  assert.equal(stored.location, undefined);
  assert.equal(stored.sourceText, "周一下午开会");
  assert.equal(stored.createdAt, CREATED_AT);
  assert.notEqual(stored.updatedAt, CREATED_AT);
  assert.equal(stored.urgency, "优先");
  assert.equal(stored.status, "completed");
  assert.deepEqual(stored.timeRules, [{
    startAt: "2026-09-22 15:00",
    endAt: "2026-10-31 23:59",
    durationMinutes: 90,
    rrule: "FREQ=WEEKLY;BYDAY=TU",
  }]);

  const filePath = path.join(root, USER_ID, "schedule", "event", "events.json");
  assert.equal(JSON.parse(fs.readFileSync(filePath, "utf-8")).length, 1);
});

test("空修改和非法规则都不会覆盖原 Event", async () => {
  setupRoot();
  const original = createFixture();

  const emptyResult = await updateEventTool.execute({ eventId: original.id }, USER_ID) as {
    success: boolean;
    error: string;
  };
  assert.equal(emptyResult.success, false);
  assert.match(emptyResult.error, /至少需要提供一个可修改字段/);

  const invalidResult = await updateEventTool.execute({
    eventId: original.id,
    timeRules: [{ startAt: "2026-09-22 18:00", endAt: "2026-09-22 16:00", durationMinutes: 60 }],
  }, USER_ID) as { success: boolean; error: string };
  assert.equal(invalidResult.success, false);
  assert.match(invalidResult.error, /endAt 不得早于 startAt/);
  assert.deepEqual(readEvents(USER_ID), [original]);
});

test("修改日程时也拒绝非单一周期规则", async () => {
  setupRoot();
  const original = createFixture();
  const result = await updateEventTool.execute({
    eventId: original.id,
    timeRules: [{
      startAt: "2026-09-21 16:00",
      endAt: "2026-12-31 16:00",
      durationMinutes: 60,
      rrule: "FREQ=WEEKLY;BYDAY=MO,WE",
    }],
  }, USER_ID) as { success: boolean; error: string };
  assert.equal(result.success, false);
  assert.match(result.error, /每周最多指定一个星期几/);
  assert.deepEqual(readEvents(USER_ID), [original]);
});

test("取消只更新状态，删除才从 events.json 物理移除", async () => {
  const root = setupRoot();
  const original = createFixture();
  const retained = createEvent(USER_ID, {
    title: "保留的日程",
    timeRules: [
      { startAt: "2026-09-23 10:00", endAt: "2026-09-23 10:00", durationMinutes: 30 },
    ],
  }, CREATED_AT);

  const cancelled = await updateEventTool.execute({
    eventId: original.id,
    status: "cancelled",
  }, USER_ID) as { success: boolean };
  assert.equal(cancelled.success, true);
  assert.equal(readEvents(USER_ID)[0].status, "cancelled");

  const deleted = await deleteEventTool.execute({ eventId: original.id }, USER_ID) as {
    success: boolean;
    eventId: string;
  };
  assert.equal(deleted.success, true);
  assert.equal(deleted.eventId, original.id);
  assert.deepEqual(readEvents(USER_ID).map((event) => event.id), [retained.id]);

  const filePath = path.join(root, USER_ID, "schedule", "event", "events.json");
  assert.deepEqual(
    JSON.parse(fs.readFileSync(filePath, "utf-8")).map((event: { id: string }) => event.id),
    [retained.id]
  );
});

test("修改或删除不存在的 Event 时返回明确错误", async () => {
  setupRoot();
  const updateResult = await updateEventTool.execute({
    eventId: "evt_missing",
    title: "不存在",
  }, USER_ID) as { success: boolean; error: string };
  const deleteResult = await deleteEventTool.execute({
    eventId: "evt_missing",
  }, USER_ID) as { success: boolean; error: string };

  assert.equal(updateResult.success, false);
  assert.match(updateResult.error, /找不到日程 evt_missing/);
  assert.equal(deleteResult.success, false);
  assert.match(deleteResult.error, /找不到日程 evt_missing/);
});
