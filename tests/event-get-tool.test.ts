/**
 * 验证 get_events 默认读取未完成 Event，并支持显式读取其他状态。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  clearEventStoreForTest,
  createEvent,
  getEventsTool,
  setEventStorageRootForTest,
  updateEvent,
} from "../src/tools/schedule_tools/event/output";

const USER_ID = "event-get-user";
const AT = "2026-09-20 20:00:00";

function setupRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-event-get-"));
  setEventStorageRootForTest(root);
  return root;
}

test.afterEach(() => {
  clearEventStoreForTest();
});

test("没有 events.json 时返回成功的空列表", async () => {
  setupRoot();
  const result = await getEventsTool.execute({}, USER_ID) as {
    success: boolean;
    events: unknown[];
  };

  assert.equal(result.success, true);
  assert.deepEqual(result.events, []);
});

test("默认只返回 confirmed，显式 all 返回全部状态和完整规则", async () => {
  setupRoot();
  const confirmed = createEvent(USER_ID, {
    title: "确认中的会议",
    timeRules: [
      { startAt: "2026-09-21 10:00", endAt: "2026-09-21 10:00", durationMinutes: 60 },
    ],
  }, AT);
  const cancelled = createEvent(USER_ID, {
    title: "取消的课程",
    urgency: "优先",
    timeRules: [
      {
        startAt: "2026-09-22 16:00",
        endAt: "2026-12-31 23:59",
        durationMinutes: 120,
        rrule: "FREQ=WEEKLY;BYDAY=TU",
      },
    ],
  }, AT);
  updateEvent(USER_ID, cancelled.id, { status: "cancelled" }, AT);

  const result = await getEventsTool.execute({}, USER_ID) as {
    success: boolean;
    events: Array<{ id: string; status: string; timeRules: unknown[] }>;
  };

  assert.equal(result.success, true);
  assert.deepEqual(result.events.map((event) => event.id), [confirmed.id]);
  const all = await getEventsTool.execute({ status: "all" }, USER_ID) as {
    events: Array<{ id: string; status: string; timeRules: unknown[] }>;
  };
  assert.deepEqual(all.events.map((event) => event.id), [confirmed.id, cancelled.id]);
  assert.deepEqual(all.events.map((event) => event.status), ["confirmed", "cancelled"]);
  assert.equal(all.events[1].timeRules.length, 1);
});

test("损坏的 events.json 返回读取失败而不是空列表", async () => {
  const root = setupRoot();
  const filePath = path.join(root, USER_ID, "schedule", "event", "events.json");
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "{broken", "utf-8");

  const result = await getEventsTool.execute({}, USER_ID) as {
    success: boolean;
    error: string;
  };

  assert.equal(result.success, false);
  assert.match(result.error, /无法读取日程数据/);
});
