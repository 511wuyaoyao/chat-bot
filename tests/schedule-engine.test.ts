/**
 * 测试提醒任务引擎的状态机、跟进策略和查询过滤。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  acknowledgeSchedule,
  addSchedule,
  clearScheduleStoreForTest,
  getDueSchedules,
  getFollowUpSchedules,
  getSchedule,
  listSchedules,
  normalizeScheduleStore,
  querySchedules,
  setScheduleRootForTest,
} from "../src/tools/schedule_tools/schedule_engine/schedule-engine";
import type { ScheduleEntry } from "../src/tools/schedule_tools/schedule_engine/types";

const USER_ID = "schedule-user";

function tmpRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-schedule-"));
}

function setupRoot(): string {
  const root = tmpRoot();
  setScheduleRootForTest(root);
  clearScheduleStoreForTest();
  return root;
}

function writeSchedules(root: string, userId: string, entries: Partial<ScheduleEntry>[]): void {
  const dir = path.join(root, userId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "schedules.json"), JSON.stringify(entries, null, 2), "utf-8");
}

test("兼容旧提醒并修复未来一次任务的已触发标记", () => {
  const root = setupRoot();
  writeSchedules(root, USER_ID, [
    {
      id: "legacy_once",
      type: "once",
      entryTitle: "研究五险一金",
      triggerAt: "2026-08-20 19:00",
      enabled: true,
      createdAt: "2026-08-11 16:15",
      lastFiredAt: "2026-08-12 19:00",
    },
  ]);

  const result = normalizeScheduleStore(USER_ID, "2026-08-19 12:00");
  const entry = getSchedule(USER_ID, "legacy_once");

  assert.equal(result.changed, true);
  assert.equal(entry?.status, "pending");
  assert.equal(entry?.lastFiredAt, undefined);
  assert.equal(entry?.followUp?.awaitingReply, false);
  assert.equal(entry?.history?.at(-1)?.type, "auto_repaired");
});

test("一次任务到期后进入待回应，且不会重复触发", () => {
  setupRoot();
  addSchedule(USER_ID, {
    id: "once_due",
    type: "once",
    entryTitle: "拿快递",
    triggerAt: "2026-08-19 09:00",
    enabled: true,
    createdAt: "2026-08-19 08:00",
  });

  const due = getDueSchedules(USER_ID, "2026-08-19 09:01");
  assert.equal(due.length, 1);
  acknowledgeSchedule(USER_ID, due[0].id, "fired", "2026-08-19 09:01");

  assert.equal(getSchedule(USER_ID, "once_due")?.status, "fired");
  assert.equal(getSchedule(USER_ID, "once_due")?.followUp?.awaitingReply, true);
  assert.equal(getDueSchedules(USER_ID, "2026-08-19 09:02").length, 0);
});

test("重复任务完成本轮后排期下一次并回到待触发", () => {
  setupRoot();
  addSchedule(USER_ID, {
    id: "daily_houdini",
    type: "recurring",
    entryTitle: "学习 Houdini",
    triggerAt: "2026-08-19 09:00",
    repeatRule: "daily:09:00",
    enabled: true,
    createdAt: "2026-08-18 09:00",
  });
  acknowledgeSchedule(USER_ID, "daily_houdini", "fired", "2026-08-19 09:00");

  const ok = acknowledgeSchedule(USER_ID, "daily_houdini", "done", "2026-08-19 09:05");
  const entry = getSchedule(USER_ID, "daily_houdini");

  assert.equal(ok, true);
  assert.equal(entry?.status, "pending");
  assert.equal(entry?.triggerAt, "2026-08-20 09:00");
  assert.equal(entry?.followUp?.awaitingReply, false);
});

test("待回应任务超过跟进间隔会提醒，每天超过上限后降级", () => {
  setupRoot();
  addSchedule(USER_ID, {
    id: "follow_once",
    type: "once",
    entryTitle: "交表",
    triggerAt: "2026-08-19 09:00",
    enabled: true,
    createdAt: "2026-08-19 08:00",
  });
  acknowledgeSchedule(USER_ID, "follow_once", "fired", "2026-08-19 09:00");

  assert.equal(getFollowUpSchedules(USER_ID, "2026-08-19 09:29").length, 0);
  const first = getFollowUpSchedules(USER_ID, "2026-08-19 09:30");
  assert.equal(first.length, 1);
  acknowledgeSchedule(USER_ID, "follow_once", "followed_up", "2026-08-19 09:30");

  acknowledgeSchedule(USER_ID, "follow_once", "followed_up", "2026-08-19 10:00");
  acknowledgeSchedule(USER_ID, "follow_once", "followed_up", "2026-08-19 10:30");

  assert.equal(getFollowUpSchedules(USER_ID, "2026-08-19 11:00").length, 0);
  assert.equal(getSchedule(USER_ID, "follow_once")?.followUp?.retryCountToday, 3);
});

test("用户回应完成、稍后和取消会写回明确状态", () => {
  setupRoot();
  addSchedule(USER_ID, {
    id: "reply_once",
    type: "once",
    entryTitle: "处理材料",
    triggerAt: "2026-08-19 09:00",
    enabled: true,
    createdAt: "2026-08-19 08:00",
  });
  acknowledgeSchedule(USER_ID, "reply_once", "fired", "2026-08-19 09:00");

  assert.equal(acknowledgeSchedule(USER_ID, "reply_once", "snoozed", "2026-08-19 09:05", { triggerAt: "2026-08-19 10:00" }), true);
  assert.equal(getSchedule(USER_ID, "reply_once")?.status, "snoozed");
  assert.equal(getSchedule(USER_ID, "reply_once")?.triggerAt, "2026-08-19 10:00");

  assert.equal(acknowledgeSchedule(USER_ID, "reply_once", "cancelled", "2026-08-19 09:10"), true);
  assert.equal(getSchedule(USER_ID, "reply_once")?.status, "cancelled");
  assert.equal(getSchedule(USER_ID, "reply_once")?.cancelledAt, "2026-08-19 09:10");
});

test("查询过滤支持今天、待回应、活跃和全部", () => {
  setupRoot();
  const entries: ScheduleEntry[] = [
    { id: "today", type: "once", entryTitle: "今天任务", triggerAt: "2026-08-19 18:00", enabled: true, createdAt: "2026-08-19 08:00", status: "pending" },
    { id: "awaiting", type: "once", entryTitle: "待回应任务", triggerAt: "2026-08-19 09:00", enabled: true, createdAt: "2026-08-19 08:00", status: "fired", followUp: { firedAt: "2026-08-19 09:00", lastPromptAt: "2026-08-19 09:00", retryCountToday: 0, totalRetryCount: 0, awaitingReply: true } },
    { id: "done", type: "once", entryTitle: "已完成任务", triggerAt: "2026-08-18 09:00", enabled: true, createdAt: "2026-08-18 08:00", status: "done" },
  ];
  for (const entry of entries) addSchedule(USER_ID, entry);

  assert.deepEqual(querySchedules(USER_ID, { scope: "today" }, "2026-08-19 12:00").map((e) => e.id), ["today", "awaiting"]);
  assert.deepEqual(querySchedules(USER_ID, { scope: "awaiting_reply" }, "2026-08-19 12:00").map((e) => e.id), ["awaiting"]);
  assert.deepEqual(querySchedules(USER_ID, { scope: "active" }, "2026-08-19 12:00").map((e) => e.id), ["today", "awaiting"]);
  assert.deepEqual(querySchedules(USER_ID, { scope: "all" }, "2026-08-19 12:00").map((e) => e.id), ["today", "awaiting", "done"]);
  assert.deepEqual(listSchedules(USER_ID).map((e) => e.status), ["pending", "fired", "done"]);
});
