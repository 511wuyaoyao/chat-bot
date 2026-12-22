/**
 * 验证 Home 日历后端的交付范围计算与「已完成」写入的错误映射。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { completeHomeDelivery, computeHomeDeliveryRange, setHomeDeliveryCompletion, changeHomeDelivery } from "../src/debug-panel/backend/schedule-browser";
import { SCHEDULE_TRACK_RADIUS_DAYS } from "../src/debug-panel/contracts/output";
import { privateCalendarMessage } from "../src/scheduler/trigger/output";
import { getDeliveriesTool, updateDeliveryTool, claimCalendarReview, pendingCalendarChanges, calendarUserMessage } from "../src/tools/schedule_tools/output";
import { DELIVERY_MESSAGES } from "../src/messages";
import { changeDeliverySchedule, runUserDeliveryScan } from "../src/tools/schedule_tools/output";
import { clearReminderStoreForTest, setReminderStorageRootForTest } from "../src/tools/schedule_tools/reminder/output";
import { expandDisplayOccurrences, expandOccurrenceRules } from "../src/utils/schedule-parser/output";
import {
  clearDeliveryStoreForTest,
  createDeliveries,
  getUltimateDeliveries,
  getDisplayDeliveries,
  setDeliveryStorageRootForTest,
  updateDeliveryStatus,
} from "../src/tools/schedule_tools/delivery/output";
import {
  clearEventStoreForTest,
  createEvent,
  readEvents,
  setEventStorageRootForTest,
} from "../src/tools/schedule_tools/event/output";
import {
  clearTaskStoreForTest,
  createTask,
  readTasks,
  setTaskStorageRootForTest,
} from "../src/tools/schedule_tools/task/output";

async function reviewPendingCalendar(userId: string, minutes: number,
  review: (userId: string, data: string, correct: (args: Record<string, unknown>) => unknown) => Promise<unknown>, now: number) {
  const batch = claimCalendarReview(userId, minutes, now);
  if (!batch) return;
  try {
    await review(userId, batch.text, batch.correct);
    batch.acknowledge();
  } finally {
    batch.release();
  }
}

const USER = "10001";
let root = "";

function useTempRoot(): void {
  const base = path.resolve(process.cwd(), "tests", ".tmp-home-delivery");
  fs.mkdirSync(base, { recursive: true });
  root = fs.mkdtempSync(path.join(base, "case-"));
  setDeliveryStorageRootForTest(root);
  setReminderStorageRootForTest(root);
  setEventStorageRootForTest(root);
  setTaskStorageRootForTest(root);
}

test.afterEach(() => {
  clearDeliveryStoreForTest();
  clearReminderStoreForTest();
  clearEventStoreForTest();
  clearTaskStoreForTest();
  if (root && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

test("周期任务可确认某次未完成，并更正为已完成而不结束系列", async () => {
  useTempRoot();
  const task = createTask(USER, { title: "每日练习", timeRules: [{ startAt: "2098-03-01 09:00",
    endAt: "2098-03-02 09:00", rrule: "FREQ=DAILY;COUNT=2" }] }, "2098-03-01 08:00");
  runUserDeliveryScan(USER, "2098-03-01 08:00", { windowDays: 3 });
  const before = getUltimateDeliveries(USER, "2098-03-01", "2098-03-02");
  assert.equal(before.length, 2);
  assert.equal(changeHomeDelivery(USER, before[0].id, "mark_incomplete").success, true);
  assert.equal(getUltimateDeliveries(USER, "2098-03-01", "2098-03-01")[0].status, "未完成");
  runUserDeliveryScan(USER, "2098-03-01 10:00", { windowDays: 3 });
  assert.equal(getUltimateDeliveries(USER, "2098-03-01", "2098-03-01").length, 1);
  assert.match(calendarUserMessage(pendingCalendarChanges(USER)?.changes ?? []), /本次未完成/);
  assert.equal(getUltimateDeliveries(USER, "2098-03-01", "2098-03-02")[1].status, "未提交");
  assert.equal(readTasks(USER).find(item => item.id === task.id)?.status, "pending");
  const corrected = await updateDeliveryTool.execute({ deliveryId: before[0].id, action: "complete" }, USER) as { success: boolean; status?: string };
  assert.equal(corrected.success, true);
  assert.equal(corrected.status, "已完成");
  const changedBack = await updateDeliveryTool.execute({ deliveryId: before[0].id, action: "mark_incomplete" }, USER) as { success: boolean; status?: string };
  assert.equal(changedBack.success, true);
  assert.equal(changedBack.status, "未完成");
  const second = await updateDeliveryTool.execute({ deliveryId: before[1].id, action: "mark_incomplete" }, USER) as { success: boolean; status?: string };
  assert.equal(second.success, true);
  assert.equal(second.status, "未完成");
});

test("逾期 DDL 推迟后重新排期，拒绝旧按钮或无效日期，完成新交付可结束任务", () => {
  useTempRoot();
  const at = "2026-12-13 09:00";
  const now = "2026-12-13 10:00";
  const task = createTask(USER, { title: "提交作业", timeRules: [{ startAt: at, endAt: at }] }, now);
  runUserDeliveryScan(USER, now, { windowDays: 3 });
  const [due] = getUltimateDeliveries(USER, "2026-12-13", "2026-12-13");
  assert.equal(due.status, "已提交");
  assert.equal(changeDeliverySchedule(USER, due.id, "finishSeries", "", now), "stale");
  for (const target of ["2026-12-13 09:30", "2026-12-32 09:00", "2026-12-14"]) {
    assert.equal(changeDeliverySchedule(USER, due.id, "postpone", target, now), "invalidTime");
  }
  const next = "2026-12-14 09:00";
  assert.equal(changeDeliverySchedule(USER, due.id, "postpone", next, now), "ok");
  assert.equal(changeDeliverySchedule(USER, due.id, "postpone", next, now), "stale");
  assert.deepEqual(readTasks(USER)[0].timeRules, [{ startAt: next, endAt: next }]);
  assert.equal(runUserDeliveryScan(USER, now, { windowDays: 3 }).created, 0);
  const [old, moved] = getUltimateDeliveries(USER, "2026-12-13", "2026-12-14");
  assert.equal(old.status, "已取消");
  assert.equal(moved.status, "未提交");
  assert.equal(moved.occurrenceId, `task:${task.id}:${next}`);
  assert.equal(moved.submittedAt, undefined);
  assert.equal(setHomeDeliveryCompletion(USER, moved.id, true).success, true);
  assert.equal(readTasks(USER)[0].status, "completed");
});

test("周期日程推迟到下次同一时刻，独立完成、再次推迟和结束周期", () => {
  useTempRoot();
  const now = "2026-12-13 10:00";
  const event = createEvent(USER, { title: "训练", timeRules: [{
    startAt: "2026-12-13 09:00", endAt: "2026-12-16 09:00", rrule: "FREQ=DAILY", durationMinutes: 30,
  }] }, now);
  runUserDeliveryScan(USER, now, { windowDays: 3 });
  const list = () => getUltimateDeliveries(USER, "2026-12-13", "2026-12-16");
  const [first, second] = list();
  assert.equal(changeDeliverySchedule(USER, first.id, "postpone", second.scheduledAt, now), "ok");
  const occurrences = () => expandOccurrenceRules({ ownerType: "event", ownerId: event.id,
    timeRules: readEvents(USER)[0].timeRules, rangeStart: "2026-12-13", rangeEnd: "2026-12-16 23:59" }).occurrences;
  assert.deepEqual(occurrences().map(item => item.scheduledAt), [second.scheduledAt, second.scheduledAt, "2026-12-15 09:00", "2026-12-16 09:00"]);
  assert.ok(occurrences().every(item => item.durationMinutes === 30));
  const moved = list().find(item => item.scheduledAt === second.scheduledAt && item.id !== second.id)!;
  assert.equal(setHomeDeliveryCompletion(USER, second.id, true).success, true);
  assert.equal(readEvents(USER)[0].status, "confirmed");
  assert.equal(changeDeliverySchedule(USER, moved.id, "postpone", "2026-12-14 10:00", now), "ok");
  assert.equal(occurrences().length, 4);
  assert.equal(runUserDeliveryScan(USER, now, { windowDays: 3 }).created, 0);
  assert.equal(changeDeliverySchedule(USER, second.id, "finishSeries", "", now), "ok");
  assert.equal(readEvents(USER)[0].status, "completed");
  assert.equal(runUserDeliveryScan(USER, "2026-12-14 10:00", { windowDays: 3 }).desktopFires.length, 0);
  assert.ok(list().every(item => item.status === "已完成"));
});

test("Agent 查询、推迟、完成、撤销与跳过周期任务共用日历状态，扫描不补发", async () => {
  useTempRoot();
  const now = "2098-03-01 07:00";
  const task = createTask(USER, { title: "拉伸", timeRules: [{
    startAt: "2098-03-01 08:00", endAt: "2098-03-04 08:00", rrule: "FREQ=DAILY",
  }] }, now);
  runUserDeliveryScan(USER, now, { windowDays: 4 });
  const query = async (date: string) => {
    const result = await getDeliveriesTool.execute({ ownerId: task.id, date }, USER);
    assert.ok("items" in result);
    return result.items;
  };
  const [first] = await query("2098-03-01");
  const update = (deliveryId: string, action: string, targetAt?: string) =>
    updateDeliveryTool.execute({ deliveryId, action, targetAt }, USER);
  assert.equal((await update(first.deliveryId, "finishSeries")).success, false);
  assert.equal((await update(first.deliveryId, "postpone")).success, false);
  const moved = await update(first.deliveryId, "postpone", "2098-03-02 08:00");
  assert.ok("deliveryId" in moved);
  assert.notEqual(moved.deliveryId, first.deliveryId);
  assert.equal((await query("2098-03-02")).length, 2);
  assert.equal((await update(first.deliveryId, "complete")).success, false);
  assert.equal((await update(moved.deliveryId, "complete")).success, true);
  assert.equal((await update(moved.deliveryId, "reopen")).success, true);
  assert.equal((await update(moved.deliveryId, "skip")).success, true);
  assert.equal((await update(moved.deliveryId, "reopen")).success, false);
  assert.equal(runUserDeliveryScan(USER, now, { windowDays: 4 }).created, 0);
  assert.deepEqual((await query("2098-03-02")).map(item => item.status).sort(), ["已跳过", "未提交"].sort());
  assert.equal(readTasks(USER)[0].status, "pending");
  assert.equal(privateCalendarMessage(USER, { messageType: "private", userId: USER })?.text, "");
});

test("前端连续改期合并，私聊确认只消费已读取的增量，群聊隔离", async () => {
  useTempRoot();
  const now = "2098-03-01 07:00";
  createTask(USER, { title: "交作业", timeRules: [{ startAt: "2098-03-01", endAt: "2098-03-01" }] }, now);
  runUserDeliveryScan(USER, now, { windowDays: 4 });
  const idAt = (day: string) => getUltimateDeliveries(USER, day, day)[0].id;
  assert.equal((await updateDeliveryTool.execute({ action: "skip", deliveryId: idAt("2098-03-01") }, USER)).success, false);
  assert.equal(changeDeliverySchedule(USER, idAt("2098-03-01"), "postpone", "2098-03-02", now), "ok");
  assert.equal(changeDeliverySchedule(USER, idAt("2098-03-02"), "postpone", "2098-03-03", now), "ok");
  assert.equal(privateCalendarMessage(USER, { messageType: "group", userId: USER }), undefined);
  const read = () => privateCalendarMessage(USER, { messageType: "private", userId: USER });
  const batch = read()!;
  assert.match(batch.text, /2098-03-01.*2098-03-03/);
  assert.doesNotMatch(batch.text, /2098-03-02/);
  assert.equal(read()?.text, batch.text);
  assert.equal(setHomeDeliveryCompletion(USER, idAt("2098-03-03"), true).success, true);
  batch.acknowledge();
  const next = read()!;
  assert.match(next.text, /完成本次/);
  assert.doesNotMatch(next.text, /推迟/);
  next.acknowledge();
  assert.equal(read(), undefined);
});

test("定时任务跨月补做只移动本次显示位置，保留 DDL，支持校准和撤销", async t => {
  useTempRoot();
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-02T17:00:41").getTime() });
  const task = createTask(USER, { title: "收衣服", timeRules: [{
    startAt: "2026-11-30 13:00", endAt: "2026-12-07 13:00", rrule: "FREQ=WEEKLY;BYDAY=MO",
  }] }, "2026-11-29 10:00");
  runUserDeliveryScan(USER, "2026-11-30 13:01", { windowDays: 10 });
  const [first, next] = getUltimateDeliveries(USER, "2026-11-30", "2026-12-07");
  const display = (day: string) => expandDisplayOccurrences({
    ownerType: "task", ownerId: task.id, timeRules: task.timeRules,
    rangeStart: day, rangeEnd: day + " 23:59",
  }, getDisplayDeliveries(USER, day, day)).map(item => item.displayAt);
  assert.equal(completeHomeDelivery(USER, first.id).success, true);
  assert.deepEqual(display("2026-11-30"), []);
  assert.deepEqual(display("2026-12-02"), ["2026-12-02 17:00"]);
  const [done, other] = getUltimateDeliveries(USER, "2026-11-30", "2026-12-07");
  assert.equal(done.scheduledAt, "2026-11-30 13:00");
  assert.equal(done.timeAccuracy, "inferred");
  assert.equal(next.scheduledAt, "2026-12-07 13:00");
  assert.deepEqual(other, next);
  assert.equal((await updateDeliveryTool.execute({ action: "correct_actual_time", deliveryId: first.id,
    actualAt: "2026-12-02 16:20", timeAccuracy: "exact" }, USER)).success, true);
  assert.deepEqual(display("2026-12-02"), ["2026-12-02 16:20"]);
  assert.equal(setHomeDeliveryCompletion(USER, first.id, false).success, true);
  assert.deepEqual(display("2026-12-02"), []);
  assert.deepEqual(display("2026-11-30"), ["2026-11-30 13:00"]);
  assert.equal(setHomeDeliveryCompletion(USER, first.id, true).success, true);
  assert.deepEqual(display("2026-12-02"), ["2026-12-02 17:00"]);
});

test("昨天的训练今天补做，两个勾选入口和聊天工具都只移动昨天那次", async t => {
  useTempRoot();
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-14T17:00:41").getTime() });
  createEvent(USER, { title: "俯卧撑训练", timeRules: [{
    startAt: "2026-12-13 13:00", endAt: "2026-12-15 13:00", durationMinutes: 30, rrule: "FREQ=DAILY",
  }] }, "2026-12-12 08:00");
  runUserDeliveryScan(USER, "2026-12-14 17:00", { windowDays: 3 });
  const list = () => getUltimateDeliveries(USER, "2026-12-13", "2026-12-15");
  const [first, ...rest] = list();
  assert.equal(first.scheduledAt, "2026-12-13 13:00");
  assert.equal(rest.length, 2);
  const check = () => {
    const [done, ...others] = list();
    assert.equal(done.scheduledAt, first.scheduledAt);
    assert.equal(done.actualAt, "2026-12-14 17:00");
    assert.equal(done.timeAccuracy, "inferred");
    assert.deepEqual(others, rest);
  };
  for (const complete of [() => completeHomeDelivery(USER, first.id),
    () => setHomeDeliveryCompletion(USER, first.id, true)]) {
    assert.equal(complete().success, true);
    check();
    assert.equal(setHomeDeliveryCompletion(USER, first.id, false).success, true);
    assert.equal(list()[0].actualAt, undefined);
  }
  const result = await getDeliveriesTool.execute({ date: "2026-12-13", ownerType: "event" }, USER);
  assert.ok("items" in result);
  assert.equal(result.items[0].deliveryId, first.id);
  const deliveryId = result.items[0].deliveryId;
  assert.equal((await updateDeliveryTool.execute({ deliveryId, action: "complete",
    actualAt: "2026-12-14 17:00", timeAccuracy: "inferred" }, USER)).success, true);
  check();
  assert.equal((await updateDeliveryTool.execute({ deliveryId, action: "correct_actual_time",
    actualAt: "2026-12-14 16:20", timeAccuracy: "exact" }, USER)).success, true);
  assert.equal(list()[0].actualAt, "2026-12-14 16:20");
  assert.deepEqual(list().slice(1), rest);
});

test("13 点计划，17 点勾选立即定位，静默期后不重复推断，保留原计划并支持撤销", async t => {
  useTempRoot();
  const tick = new Date("2026-12-13T17:00:41").getTime();
  t.mock.timers.enable({ apis: ["Date"], now: tick });
  const event = createEvent(USER, { title: "训练", timeRules: [{
    startAt: "2026-12-13 13:00", endAt: "2026-12-14 13:00", durationMinutes: 30, rrule: "FREQ=DAILY",
  }] });
  runUserDeliveryScan(USER, "2026-12-13 17:00", { windowDays: 3 });
  const list = () => getUltimateDeliveries(USER, "2026-12-13", "2026-12-14");
  const [first, second] = list();
  assert.equal(completeHomeDelivery(USER, first.id).success, true);
  assert.equal(list()[0].actualAt, "2026-12-13 17:00");
  let calls = 0;
  const review = async (id: string, text: string, correct: (args: Record<string, unknown>) => unknown) => {
    calls++;
    assert.equal(id, USER);
    assert.equal(JSON.parse(text.split("\n")[1]).changes[0].changedAt, "2026-12-13 17:00");
    for (const d of [first, second]) correct({ action: "correct_actual_time", deliveryId: d.id, actualAt: "2026-12-13 17:00" });
  };
  await reviewPendingCalendar(USER, 5, review, tick + 299999);
  assert.equal(calls, 0);
  await Promise.all([0, 1].map(() => reviewPendingCalendar(USER, 5, review, tick + 300000)));
  assert.equal(calls, 1);
  assert.equal(list()[0].actualAt, "2026-12-13 17:00");
  assert.equal(list()[0].timeAccuracy, "inferred");
  assert.equal(list()[0].scheduledAt, first.scheduledAt);
  assert.deepEqual(list()[1], second);
  assert.deepEqual(readEvents(USER)[0].timeRules, event.timeRules);
  assert.equal(pendingCalendarChanges(USER), undefined);
  assert.equal(setHomeDeliveryCompletion(USER, first.id, false).success, true);
  assert.equal(list()[0].actualAt, undefined);
  assert.equal((await updateDeliveryTool.execute({ deliveryId: first.id, action: "complete",
    actualAt: "2026-12-13 15:00", timeAccuracy: "exact" }, USER)).success, true);
  assert.equal(list()[0].actualAt, "2026-12-13 15:00");
  assert.equal((await updateDeliveryTool.execute({ deliveryId: first.id, action: "correct_actual_time",
    actualAt: "2026-12-13 16:00", timeAccuracy: "inferred" }, USER)).success, false);
});

test("末次改期重置等待，完成后撤销抵消，私聊抢先消费，失败不重复请求", async t => {
  useTempRoot();
  const tick = new Date("2026-12-13T17:00:00").getTime();
  t.mock.timers.enable({ apis: ["Date"], now: tick });
  createTask(USER, { title: "交件", timeRules: [{ startAt: "2026-12-13 13:00", endAt: "2026-12-13 13:00" }] });
  runUserDeliveryScan(USER, "2026-12-13 17:00", { windowDays: 3 });
  const current = () => getUltimateDeliveries(USER, "2026-12-13", "2026-12-16").find(d => d.status !== "已取消")!;
  const id = current().id;
  let count = 0;
  const review = async () => { count++; };
  completeHomeDelivery(USER, id);
  setHomeDeliveryCompletion(USER, id, false);
  await reviewPendingCalendar(USER, 5, review, tick + 300000);
  assert.equal(count, 0);
  assert.equal(changeDeliverySchedule(USER, id, "postpone", "2026-12-14 13:00"), "ok");
  t.mock.timers.tick(120000);
  assert.equal(changeDeliverySchedule(USER, current().id, "postpone", "2026-12-15 13:00"), "ok");
  await reviewPendingCalendar(USER, 5, review, tick + 300000);
  assert.equal(count, 0);
  const chat = privateCalendarMessage(USER, { messageType: "private", userId: USER })!;
  const release = chat.claim()!;
  await reviewPendingCalendar(USER, 5, review, tick + 420000);
  chat.acknowledge();
  release();
  await reviewPendingCalendar(USER, 5, review, tick + 420000);
  assert.equal(count, 0);
  setHomeDeliveryCompletion(USER, current().id, true);
  await assert.rejects(reviewPendingCalendar(USER, 5, async () => { throw new Error("timeout"); }, tick + 420000));
  await reviewPendingCalendar(USER, 5, review, tick + 900000);
  assert.equal(count, 0);
  assert.ok(privateCalendarMessage(USER, { messageType: "private", userId: USER })?.text);
});

test("computeHomeDeliveryRange 覆盖 13 天轨道，并向前扩展到最早规则起点", () => {
  const trackOnly = computeHomeDeliveryRange(null, "2026-10-15");
  assert.equal(SCHEDULE_TRACK_RADIUS_DAYS, 6);
  assert.equal(trackOnly.start, "2026-10-09");
  assert.equal(trackOnly.end, "2026-10-21");

  const withEarlyRule = computeHomeDeliveryRange("2026-08-01 09:00", "2026-10-15");
  assert.equal(withEarlyRule.start, "2026-08-01");
  assert.equal(withEarlyRule.end, trackOnly.end);

  const lateRule = computeHomeDeliveryRange("2027-01-01", "2026-10-15");
  assert.equal(lateRule.start, trackOnly.start);

  const expanded = computeHomeDeliveryRange(null, "2026-10-15", 20, 35);
  assert.deepEqual(expanded, { start: "2026-09-25", end: "2026-11-19" });
  const reduced = computeHomeDeliveryRange(null, "2026-10-15", 3, 3);
  assert.deepEqual(reduced, { start: "2026-10-12", end: "2026-10-18" });
  const invalid = computeHomeDeliveryRange(null, "2026-10-15", 1000, -1);
  assert.deepEqual(invalid, trackOnly);
});

test("completeHomeDelivery 把已提交的终极提醒标记为已完成", () => {
  useTempRoot();
  const task = createTask(USER, {
    title: "交作业",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }],
  }, "2026-10-01 08:00");
  createDeliveries(USER, [
    {
      ownerType: "task",
      ownerId: task.id,
      reminderId: "rmd_tsk_1",
      occurrenceId: `task:${task.id}:2026-10-15 09:00`,
      scheduledAt: "2026-10-15 09:00",
      deliveryType: "终极提醒",
    },
  ], "2026-10-01 08:00");
  const id = `dlv_task_${task.id}_2026-10-15_09_00`;
  updateDeliveryStatus(USER, id, "已提交", "2026-10-15 09:00");

  const result = completeHomeDelivery(USER, id);
  assert.equal(result.success, true);
  assert.equal(result.delivery?.status, "已完成");
  assert.equal(result.delivery?.completedAt !== undefined, true);
  assert.equal(readTasks(USER)[0].status, "completed");
});

test("弹窗完成切换可往返归档与待处理，并同步一次性 Task", () => {
  useTempRoot();
  const task = createTask(USER, {
    title: "交作业",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" }],
  }, "2026-10-01 08:00");
  const [delivery] = createDeliveries(USER, [{
    ownerType: "task", ownerId: task.id, reminderId: "rmd_test",
    occurrenceId: `task:${task.id}:2026-10-15 09:00`,
    scheduledAt: "2026-10-15 09:00", deliveryType: "终极提醒",
  }], "2026-10-01 08:00");
  updateDeliveryStatus(USER, delivery.id, "已提交", "2026-10-15 09:00");

  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, true).delivery?.status, "已完成");
  assert.equal(readTasks(USER)[0].status, "completed");
  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, false).delivery?.status, "已提交");
  assert.equal(readTasks(USER)[0].status, "pending");
  assert.equal(getUltimateDeliveries(USER, "2026-10-15", "2026-10-15")[0].completedAt, undefined);
  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, true).delivery?.status, "已完成");
  assert.equal(readTasks(USER)[0].status, "completed");
});

test("一次性 Event 的逾期卡片完成后同步宿主状态", () => {
  useTempRoot();
  const event = createEvent(USER, {
    title: "取充电器",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00", durationMinutes: 60 }],
  }, "2026-10-01 08:00");
  const [delivery] = createDeliveries(USER, [{
    ownerType: "event", ownerId: event.id, reminderId: "rmd_test",
    occurrenceId: `event:${event.id}:2026-10-15 09:00`,
    scheduledAt: "2026-10-15 09:00", deliveryType: "终极提醒",
  }], "2026-10-01 08:00");
  updateDeliveryStatus(USER, delivery.id, "已提交", "2026-10-15 09:00");

  assert.equal(completeHomeDelivery(USER, delivery.id).success, true);
  assert.equal(readEvents(USER)[0].status, "completed");
});

test("一次性 Event 的弹窗完成与撤销同步宿主状态", () => {
  useTempRoot();
  const event = createEvent(USER, {
    title: "面试",
    timeRules: [{ startAt: "2026-10-20 19:00", endAt: "2026-10-20 19:00", durationMinutes: 60 }],
  }, "2026-10-01 08:00");
  const [delivery] = createDeliveries(USER, [{
    ownerType: "event", ownerId: event.id, reminderId: "rmd_test",
    occurrenceId: `event:${event.id}:2026-10-20 19:00`,
    scheduledAt: "2026-10-20 19:00", deliveryType: "终极提醒",
  }], "2026-10-01 08:00");

  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, true).delivery?.status, "已完成");
  assert.equal(readEvents(USER)[0].status, "completed");
  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, false).delivery?.status, "未提交");
  assert.equal(readEvents(USER)[0].status, "confirmed");
});

test("多个离散 Event 实例全部完成才结束宿主；周期 Event 保持 confirmed", () => {
  useTempRoot();
  const multi = createEvent(USER, {
    title: "两场面试",
    timeRules: [
      { startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00", durationMinutes: 60 },
      { startAt: "2026-10-16 09:00", endAt: "2026-10-16 09:00", durationMinutes: 60 },
    ],
  }, "2026-10-01 08:00");
  const recurring = createEvent(USER, {
    title: "每周上课",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-11-15 09:00", durationMinutes: 60, rrule: "FREQ=WEEKLY" }],
  }, "2026-10-01 08:00");
  const deliveries = createDeliveries(USER, [
    { ownerId: multi.id, scheduledAt: "2026-10-15 09:00" },
    { ownerId: multi.id, scheduledAt: "2026-10-16 09:00" },
    { ownerId: recurring.id, scheduledAt: "2026-10-15 09:00" },
  ].map(({ ownerId, scheduledAt }) => ({
    ownerType: "event" as const, ownerId, reminderId: `rmd_${ownerId}`,
    occurrenceId: `event:${ownerId}:${scheduledAt}`,
    scheduledAt, deliveryType: "终极提醒" as const,
  })), "2026-10-01 08:00");

  assert.equal(setHomeDeliveryCompletion(USER, deliveries[0].id, true).success, true);
  assert.equal(readEvents(USER).find((event) => event.id === multi.id)?.status, "confirmed");
  assert.equal(setHomeDeliveryCompletion(USER, deliveries[2].id, true).success, true);
  assert.equal(readEvents(USER).find((event) => event.id === recurring.id)?.status, "confirmed");
  assert.equal(setHomeDeliveryCompletion(USER, deliveries[1].id, true).success, true);
  assert.equal(readEvents(USER).find((event) => event.id === multi.id)?.status, "completed");
  assert.equal(setHomeDeliveryCompletion(USER, deliveries[0].id, false).success, true);
  assert.equal(readEvents(USER).find((event) => event.id === multi.id)?.status, "confirmed");
});

test("未到点的终极提醒也能切换，撤销后恢复未提交", () => {
  useTempRoot();
  const [delivery] = createDeliveries(USER, [{
    ownerType: "event", ownerId: "evt_test", reminderId: "rmd_test",
    occurrenceId: "event:evt_test:2026-10-20 19:00",
    scheduledAt: "2026-10-20 19:00", deliveryType: "终极提醒",
  }], "2026-10-01 08:00");
  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, true).delivery?.status, "已完成");
  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, false).delivery?.status, "未提交");
});

test("弹窗接口拒绝普通提醒与重复撤销", () => {
  useTempRoot();
  const [delivery] = createDeliveries(USER, [{
    ownerType: "event", ownerId: "evt_test", reminderId: "rmd_test",
    occurrenceId: "event:evt_test:2026-10-20 19:00",
    scheduledAt: "2026-10-20 19:00", deliveryType: "普通提醒",
  }], "2026-10-01 08:00");
  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, true).error, DELIVERY_MESSAGES.invalidTransition);
  assert.equal(setHomeDeliveryCompletion(USER, delivery.id, false).error, DELIVERY_MESSAGES.invalidTransition);
});

test("多次一次性 DDL 全部完成前不结束 Task；周期 Task 保持 pending", () => {
  useTempRoot();
  const multi = createTask(USER, {
    title: "分两次提交",
    timeRules: [
      { startAt: "2026-10-15 09:00", endAt: "2026-10-15 09:00" },
      { startAt: "2026-10-16 09:00", endAt: "2026-10-16 09:00" },
    ],
  }, "2026-10-01 08:00");
  const recurring = createTask(USER, {
    title: "每周整理",
    timeRules: [{ startAt: "2026-10-15 09:00", endAt: "2026-11-15 09:00", rrule: "FREQ=WEEKLY" }],
  }, "2026-10-01 08:00");
  const inputs = [
    { ownerId: multi.id, scheduledAt: "2026-10-15 09:00" },
    { ownerId: multi.id, scheduledAt: "2026-10-16 09:00" },
    { ownerId: recurring.id, scheduledAt: "2026-10-15 09:00" },
  ].map(({ ownerId, scheduledAt }) => ({
    ownerType: "task" as const,
    ownerId,
    reminderId: `rmd_${ownerId}`,
    occurrenceId: `task:${ownerId}:${scheduledAt}`,
    scheduledAt,
    deliveryType: "终极提醒" as const,
  }));
  const deliveries = createDeliveries(USER, inputs, "2026-10-01 08:00");
  for (const delivery of deliveries) updateDeliveryStatus(USER, delivery.id, "已提交", delivery.scheduledAt);

  assert.equal(completeHomeDelivery(USER, deliveries[0].id).success, true);
  assert.equal(readTasks(USER).find((task) => task.id === multi.id)?.status, "pending");
  assert.equal(completeHomeDelivery(USER, deliveries[2].id).success, true);
  assert.equal(readTasks(USER).find((task) => task.id === recurring.id)?.status, "pending");
  assert.equal(completeHomeDelivery(USER, deliveries[1].id).success, true);
  assert.equal(readTasks(USER).find((task) => task.id === multi.id)?.status, "completed");
});

test("completeHomeDelivery 把领域错误映射为中文文案", () => {
  useTempRoot();
  const missing = completeHomeDelivery(USER, "dlv_missing");
  assert.equal(missing.success, false);
  assert.equal(missing.error, DELIVERY_MESSAGES.notFound);

  createDeliveries(USER, [
    {
      ownerType: "task",
      ownerId: "tsk_1",
      reminderId: "rmd_tsk_1",
      occurrenceId: "task:tsk_1:2026-10-15 09:00",
      scheduledAt: "2026-10-15 09:00",
      deliveryType: "终极提醒",
    },
  ], "2026-10-01 08:00");
  const id = "dlv_task_tsk_1_2026-10-15_09_00";

  const notSubmitted = completeHomeDelivery(USER, id);
  assert.equal(notSubmitted.success, false);
  assert.equal(notSubmitted.error, DELIVERY_MESSAGES.invalidTransition);

  updateDeliveryStatus(USER, id, "已提交", "2026-10-15 09:00");
  assert.equal(completeHomeDelivery(USER, id).success, true);
  const again = completeHomeDelivery(USER, id);
  assert.equal(again.success, false);
  assert.equal(again.error, DELIVERY_MESSAGES.alreadyFinished);
});
