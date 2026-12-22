/**
 * 验证截止交付曲线从零分增长至强制边界，且逾期后不再进入候选。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { DeadlineDeliveryModel } from "../src/tools/schedule_tools/reminder/deadline_delivery/output";

const DAY = 86_400_000;
const DDL = 7 * DAY;

test("关注窗口内单调增长，DDL 强制，逾期退出", () => {
  const model = new DeadlineDeliveryModel({ attentionWindowDays: 7, urgencyMultiplier: 1 });
  assert.equal(model.evaluate(-DAY, DDL).eligible, false);
  assert.equal(model.evaluate(0, DDL).score, 0);
  const middle = model.evaluate(3.5 * DAY, DDL);
  const near = model.evaluate(6.5 * DAY, DDL);
  assert.ok(middle.score !== null && near.score !== null && near.score > middle.score);
  assert.deepEqual(model.evaluate(DDL, DDL), { eligible: true, forced: true, score: null, phase: 1 });
  assert.equal(model.evaluate(DDL + 1, DDL).eligible, false);
});

test("紧急度只缩放有限分数；无效参数被拒绝", () => {
  const normal = new DeadlineDeliveryModel({ attentionWindowDays: 7, urgencyMultiplier: 1 });
  const urgent = new DeadlineDeliveryModel({ attentionWindowDays: 7, urgencyMultiplier: 2 });
  assert.equal(urgent.evaluate(6 * DAY, DDL).score, 2 * (normal.evaluate(6 * DAY, DDL).score ?? 0));
  assert.throws(() => new DeadlineDeliveryModel({ attentionWindowDays: 0, urgencyMultiplier: 1 }), RangeError);
});
