/**
 * 验证进展跟进曲线的强制边界、单调性和窗口末端的斜率衔接。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { ProgressCheckinModel } from "../src/tools/schedule_tools/reminder/progress_checkin/output";

const DAY = 86_400_000;
const TARGET = 7 * DAY;

function model(escalationFactor: number): ProgressCheckinModel {
  return new ProgressCheckinModel({
    targetIntervalDays: 7,
    flexDays: 2,
    escalationFactor,
    urgencyMultiplier: 1,
  });
}

function score(m: ProgressCheckinModel, day: number): number {
  const result = m.evaluate(day * DAY, TARGET);
  assert.equal(result.forced, false);
  assert.notEqual(result.score, null);
  return result.score!;
}

test("窗口起始为零分，0 平台、低于 0.5 减速、高于 0.5 加速", () => {
  assert.equal(model(0).evaluate(4 * DAY, TARGET).eligible, false);
  for (const r of [0, 0.25, 0.5, 0.75]) {
    const m = model(r);
    assert.equal(score(m, 5), 0);
    assert.ok(score(m, 7) > score(m, 5));
    assert.ok(score(m, 9) > score(m, 7));
  }
  assert.ok(Math.abs(score(model(0), 11) - score(model(0), 9)) < 0.01);
  const low = model(0.25), middle = model(0.5), high = model(0.75);
  const gain = (m: ProgressCheckinModel, from: number) => score(m, from + 1) - score(m, from);
  assert.ok(gain(low, 9) > gain(low, 10));
  assert.ok(Math.abs(gain(middle, 9) - gain(middle, 10)) < 0.01);
  assert.ok(gain(high, 9) < gain(high, 10));
});

test("0.5 曲线穿越窗口末端时斜率连续；1 到达强制边界", () => {
  const m = model(0.5);
  const left = (score(m, 9) - score(m, 8.99)) / 0.01;
  const right = (score(m, 9.01) - score(m, 9)) / 0.01;
  assert.ok(Math.abs(left - right) < 0.1);
  const forced = model(1).evaluate(9 * DAY, TARGET);
  assert.equal(forced.forced, true);
  assert.equal(forced.score, null);
  assert.throws(() => model(1.1), RangeError);
  assert.doesNotThrow(() => new ProgressCheckinModel({
    targetIntervalDays: 3,
    flexDays: 2,
    escalationFactor: 0.5,
    urgencyMultiplier: 1,
  }));
  assert.throws(() => new ProgressCheckinModel({
    targetIntervalDays: 2,
    flexDays: 2,
    escalationFactor: 0.5,
    urgencyMultiplier: 1,
  }), RangeError);
});
