/**
 * 验证 create_event 的参数约束、Event 数据生成和原子 JSON 持久化。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  clearEventStoreForTest,
  createEventTool,
  readEvents,
  setEventStorageRootForTest,
} from "../src/tools/schedule_tools/event/output";
import {
  clearReminderStoreForTest,
  readReminders,
  setReminderStorageRootForTest,
} from "../src/tools/schedule_tools/reminder/output";
import {
  clearDeliverySettingsForTest,
  clearDeliveryStoreForTest,
  setDeliverySettingsRootForTest,
  setDeliveryStorageRootForTest,
} from "../src/tools/schedule_tools/delivery/output";

const USER_ID = "event-tool-user";

function setupRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-event-"));
  setEventStorageRootForTest(root);
  setReminderStorageRootForTest(root);
  setDeliveryStorageRootForTest(root);
  setDeliverySettingsRootForTest(root);
  return root;
}

test.afterEach(() => {
  clearEventStoreForTest();
  clearReminderStoreForTest();
  clearDeliveryStoreForTest();
  clearDeliverySettingsForTest();
});

test("工具说明明确区分一次性、重复和多规则日程", () => {
  const description = createEventTool.definition.function.description;
  const guide = createEventTool.usageGuide ?? "";

  assert.match(description, /timeRules 是实例生成项列表/);
  assert.match(description, /只有重复项才填写 RFC 5545 rrule/);
  assert.match(description, /一次性日程必须只有一个不含 rrule 且 startAt=endAt 的生成项/);
  assert.match(guide, /FREQ=WEEKLY;BYDAY=MO/);
  assert.match(guide, /多个星期几必须拆成多条 timeRules/);
  assert.match(description, /单条重复 rule 必须严格等间隔且每周期只生成一个实例/);
  assert.match(guide, /实例结束时间等于实例开始时间加 durationMinutes/);
  assert.match(guide, /不要用 COUNT=1 伪造重复规则/);
  assert.match(guide, /时间、持续时长、计算范围或重复规律不同，就拆成多条 timeRules/);
});

test("创建简单 Event 并写入用户 schedule/event/events.json", async () => {
  const root = setupRoot();
  const result = await createEventTool.execute({
    title: " 项目会议 ",
    description: " 确认下一阶段镜头 ",
    sourceText: " 明天下午四点到六点开项目会议 ",
    location: " 三楼会议室 ",
    timeRules: [{ startAt: "2026-09-18 16:00", endAt: "2026-09-18 16:00", durationMinutes: 120 }],
  }, USER_ID) as { success: boolean; event: { id: string; title: string } };

  assert.equal(result.success, true);
  assert.match(result.event.id, /^evt_[0-9a-f-]{36}$/);
  assert.equal(result.event.title, "项目会议");

  const filePath = path.join(root, USER_ID, "schedule", "event", "events.json");
  const stored = JSON.parse(fs.readFileSync(filePath, "utf-8"));
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0].timeRules, [
    { startAt: "2026-09-18 16:00", endAt: "2026-09-18 16:00", durationMinutes: 120 },
  ]);
  assert.equal(stored[0].description, "确认下一阶段镜头");
  assert.equal(stored[0].sourceText, "明天下午四点到六点开项目会议");
  assert.equal(stored[0].location, "三楼会议室");
  assert.equal(stored[0].urgency, "正常");
  assert.equal(stored[0].status, "confirmed");
  assert.equal(typeof stored[0].createdAt, "string");
  assert.equal(stored[0].updatedAt, stored[0].createdAt);
  assert.deepEqual(
    readReminders(USER_ID).map(({ ownerType, ownerId, reminderType }) => ({ ownerType, ownerId, reminderType })),
    [{ ownerType: "event", ownerId: result.event.id, reminderType: "default" }]
  );
});

test("复杂 Event 保留多条规则并规范化 RRULE", async () => {
  setupRoot();
  const result = await createEventTool.execute({
    title: "课程",
    urgency: "优先",
    timeRules: [
      {
        startAt: "2026-09-21 16:00",
        endAt: "2026-12-31 23:59",
        durationMinutes: 120,
        rrule: "freq=weekly;byday=mo",
      },
      {
        startAt: "2026-09-22 16:00",
        endAt: "2026-12-31 23:59",
        durationMinutes: 120,
        rrule: "FREQ=WEEKLY;BYDAY=TU",
      },
    ],
  }, USER_ID) as { success: boolean };

  assert.equal(result.success, true);
  const [event] = readEvents(USER_ID);
  assert.equal(event.timeRules.length, 2);
  assert.equal(event.urgency, "优先");
  assert.equal(event.timeRules[0].rrule, "FREQ=WEEKLY;BYDAY=MO");
  assert.equal(event.timeRules[0].excludeDates, undefined);
});

test("拒绝一条重复规则在同一周期生成多个实例", async () => {
  setupRoot();
  const result = await createEventTool.execute({
    title: "周一和周三课程",
    timeRules: [{
      startAt: "2026-09-21 16:00",
      endAt: "2026-12-31 16:00",
      durationMinutes: 60,
      rrule: "FREQ=WEEKLY;BYDAY=MO,WE",
    }],
  }, USER_ID) as { success: boolean; error: string };
  assert.equal(result.success, false);
  assert.match(result.error, /每周最多指定一个星期几/);
  assert.deepEqual(readEvents(USER_ID), []);
});

test("拒绝重复规则的排除日期和非固定间隔频率", async () => {
  setupRoot();
  const excluded = await createEventTool.execute({
    title: "会跳过的课程",
    timeRules: [{
      startAt: "2026-09-21 16:00",
      endAt: "2026-12-31 16:00",
      durationMinutes: 60,
      rrule: "FREQ=WEEKLY;BYDAY=MO",
      excludeDates: ["2026-10-05"],
    }],
  }, USER_ID) as { success: boolean; error: string };
  assert.equal(excluded.success, false);
  assert.match(excluded.error, /不能使用 excludeDates/);

  const monthly = await createEventTool.execute({
    title: "月会",
    timeRules: [{
      startAt: "2026-09-21 16:00",
      endAt: "2027-09-21 16:00",
      durationMinutes: 60,
      rrule: "FREQ=MONTHLY",
    }],
  }, USER_ID) as { success: boolean; error: string };
  assert.equal(monthly.success, false);
  assert.match(monthly.error, /固定间隔的单一序列/);
  assert.deepEqual(readEvents(USER_ID), []);
});

test("拒绝未知的紧急程度", async () => {
  const root = setupRoot();
  const result = await createEventTool.execute({
    title: "错误级别",
    urgency: "非常着急",
    timeRules: [{ startAt: "2026-09-18 16:00", endAt: "2026-09-18 16:00", durationMinutes: 60 }],
  }, USER_ID) as { success: boolean; error: string };

  assert.equal(result.success, false);
  assert.match(result.error, /宽松、正常、优先或紧急/);
  assert.equal(fs.existsSync(path.join(root, USER_ID, "schedule", "event", "events.json")), false);
});

test("拒绝规则终点早于规则起点且不创建文件", async () => {
  const root = setupRoot();
  const result = await createEventTool.execute({
    title: "错误日程",
    timeRules: [{ startAt: "2026-09-18 18:00", endAt: "2026-09-18 16:00" }],
  }, USER_ID) as { success: boolean; error: string };

  assert.equal(result.success, false);
  assert.match(result.error, /endAt 不得早于 startAt/);
  assert.equal(fs.existsSync(path.join(root, USER_ID, "schedule", "event", "events.json")), false);
});

test("拒绝缺失或无效的实例持续时间", async () => {
  const root = setupRoot();
  const result = await createEventTool.execute({
    title: "缺少持续时间",
    timeRules: [{ startAt: "2026-09-18 16:00", endAt: "2026-09-18 16:00" }],
  }, USER_ID) as { success: boolean; error: string };

  assert.equal(result.success, false);
  assert.match(result.error, /durationMinutes 必须是大于 0 的整数/);
  assert.equal(fs.existsSync(path.join(root, USER_ID, "schedule", "event", "events.json")), false);
});

test("损坏的 events.json 会返回读取失败且不会被空数据覆盖", async () => {
  const root = setupRoot();
  const filePath = path.join(root, USER_ID, "schedule", "event", "events.json");
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "{broken", "utf-8");

  const result = await createEventTool.execute({
    title: "不会写入",
    timeRules: [{ startAt: "2026-09-18 16:00", endAt: "2026-09-18 16:00", durationMinutes: 60 }],
  }, USER_ID) as { success: boolean; error: string };

  assert.equal(result.success, false);
  assert.match(result.error, /无法读取日程数据/);
  assert.equal(fs.readFileSync(filePath, "utf-8"), "{broken");
});
