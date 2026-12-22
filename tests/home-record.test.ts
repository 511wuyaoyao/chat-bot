/** 验证时段记录在周历中的日期、边界时刻与跨日时段映射。 */

import assert from "node:assert/strict";
import test from "node:test";
import { expandRecordOccurrences } from "../src/debug-panel/frontend/views/home/record-occurrences";
import type { ScheduleRecordItem } from "../src/debug-panel/contracts/output";

function record(overrides: Partial<ScheduleRecordItem>): ScheduleRecordItem {
  return {
    id: "record-1",
    activity: "看电影",
    category: "other",
    occurredOn: "2026-10-16",
    timeAccuracy: "date_only",
    origin: "user_stated",
    evidence: "刚看完电影",
    verificationStatus: "unverified",
    createdAt: "2026-10-16T20:00:00.000Z",
    updatedAt: "2026-10-16T20:00:00.000Z",
    ...overrides,
  };
}

test("只有日期的记录保留未知时刻标签，由时间轴区块展示", () => {
  const [item] = expandRecordOccurrences([record({})], "2026-10-15", "2026-10-17");
  assert.equal(item.dateKey, "2026-10-16");
  assert.equal(item.hasTime, false);
  assert.equal(item.timeLabel, "时间未确定");
  assert.equal(item.title, "看电影");
  assert.equal(item.category, "other");
});

test("睡眠与运动类别在跨日及单日色块中保留", () => {
  const sleep = expandRecordOccurrences([record({ category: "sleep", startAt: "2026-10-16 23:00", endAt: "2026-10-17 07:00" })], "2026-10-16", "2026-10-17");
  const exercise = expandRecordOccurrences([record({ category: "exercise", startAt: "2026-10-16 18:00", endAt: "2026-10-16 19:00" })], "2026-10-16", "2026-10-17");
  assert.deepEqual(sleep.map((item) => item.category), ["sleep", "sleep"]);
  assert.deepEqual(exercise.map((item) => item.category), ["exercise"]);
});

test("单侧时刻显示为短条，并保留原始时间说明", () => {
  const [item] = expandRecordOccurrences([record({ endAt: "2026-10-16 21:30", timeAccuracy: "approximate" })], "2026-10-16", "2026-10-16");
  assert.equal(item.hasTime, true);
  assert.equal(item.startMinutes, 21 * 60 + 30);
  assert.equal(item.durationMinutes, 0);
  assert.equal(item.detailTimeLabel, "结束 2026-10-16 21:30");
});

test("跨日记录按自然日拆成两个时段，裁剪到可见日期", () => {
  const example = record({
    startAt: "2026-10-16 23:00",
    endAt: "2026-10-17 01:30",
    timeAccuracy: "approximate",
  });
  const items = expandRecordOccurrences([example], "2026-10-16", "2026-10-17");
  assert.deepEqual(items.map((item) => [item.dateKey, item.startMinutes, item.durationMinutes]), [
    ["2026-10-16", 1380, 60],
    ["2026-10-17", 0, 90],
  ]);
  assert.equal(expandRecordOccurrences([example], "2026-10-17", "2026-10-17").length, 1);
});

test("已否定记录不显示", () => {
  assert.deepEqual(expandRecordOccurrences([record({ verificationStatus: "rejected" })], "2026-10-16", "2026-10-16"), []);
});
