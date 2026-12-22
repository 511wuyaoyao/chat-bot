/**
 * 验证多时间规则的分类、展开、去重、冲突检测与逾期判断。
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyTimeRules,
  expandOccurrenceRules,
  isOccurrenceOverdue,
} from "../src/utils/schedule-parser/output";

test("classifyTimeRules 区分一次性、多实例和周期规则", () => {
  assert.equal(classifyTimeRules([{ startAt: "2026-09-20 09:00", endAt: "2026-09-20 09:00" }]), "single");
  assert.equal(classifyTimeRules([
    { startAt: "2026-09-20 09:00", endAt: "2026-09-20 09:00" },
    { startAt: "2026-09-21 09:00", endAt: "2026-09-21 09:00" },
  ]), "multi-instance");
  assert.equal(classifyTimeRules([
    { startAt: "2026-09-20 09:00", endAt: "2026-09-30 09:00", rrule: "FREQ=DAILY" },
  ]), "recurring");
});

test("多个 rule 命中同一 Task 时刻时合并为一个实例", () => {
  const result = expandOccurrenceRules({
    ownerType: "task",
    ownerId: "task-1",
    rangeStart: "2026-09-20 00:00",
    rangeEnd: "2026-09-22 23:59",
    timeRules: [
      { startAt: "2026-09-20 09:00", endAt: "2026-09-22 09:00", rrule: "FREQ=DAILY" },
      { startAt: "2026-09-21 09:00", endAt: "2026-09-21 09:00" },
    ],
  });

  assert.equal(result.occurrences.length, 3);
  assert.deepEqual(result.occurrences[1].sourceRuleIndexes, [0, 1]);
  assert.equal(result.occurrences[1].occurrenceId, "task:task-1:2026-09-21 09:00");
});

test("Event 同一时刻的持续时间不一致时报告冲突", () => {
  const result = expandOccurrenceRules({
    ownerType: "event",
    ownerId: "event-1",
    rangeStart: "2026-09-20 00:00",
    rangeEnd: "2026-09-20 23:59",
    timeRules: [
      { startAt: "2026-09-20 09:00", endAt: "2026-09-20 09:00", durationMinutes: 60 },
      { startAt: "2026-09-20 09:00", endAt: "2026-09-20 09:00", durationMinutes: 90 },
    ],
  });

  assert.equal(result.occurrences.length, 1);
  assert.deepEqual(result.conflicts, [{
    code: "duration_mismatch",
    scheduledAt: "2026-09-20 09:00",
    sourceRuleIndexes: [0, 1],
    durationMinutes: [60, 90],
  }]);
});

test("逾期判断区分 Task、Event 与 Marker", () => {
  const task = expandOccurrenceRules({
    ownerType: "task",
    ownerId: "task-1",
    rangeStart: "2026-09-20 00:00",
    rangeEnd: "2026-09-20 23:59",
    timeRules: [{ startAt: "2026-09-20 09:00", endAt: "2026-09-20 09:00" }],
  }).occurrences[0];
  const event = expandOccurrenceRules({
    ownerType: "event",
    ownerId: "event-1",
    rangeStart: "2026-09-20 00:00",
    rangeEnd: "2026-09-20 23:59",
    timeRules: [{ startAt: "2026-09-20 09:00", endAt: "2026-09-20 09:00", durationMinutes: 60 }],
  }).occurrences[0];
  const marker = { ...task, ownerType: "marker" as const };

  assert.equal(isOccurrenceOverdue(task, "2026-09-20 09:01"), true);
  assert.equal(isOccurrenceOverdue(task, "2026-09-20 09:00"), true);
  assert.equal(isOccurrenceOverdue(event, "2026-09-20 09:59"), false);
  assert.equal(isOccurrenceOverdue(event, "2026-09-20 10:00"), true);
  assert.equal(isOccurrenceOverdue(event, "2026-09-20 10:01"), true);
  assert.equal(isOccurrenceOverdue(marker, "2026-09-21 09:00"), false);
});
