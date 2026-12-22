/** 用虚拟时钟验证日历操作仅在事件发生后调度，且每个用户独立等待。 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { config } from "../src/config/output";
import { startCalendarDebounce } from "../src/scheduler/output";
import {
  appendCalendarChange, clearDeliverySettingsForTest, clearDeliveryStoreForTest,
  pendingCalendarChanges, setDeliverySettingsRootForTest, setDeliveryStorageRootForTest,
  updateDeliverySettings,
} from "../src/tools/schedule_tools/delivery/output";

function setup(t: import("node:test").TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-debounce-"));
  const users = config.qq.users;
  config.qq.users = ["a", "b"].map(id => ({ id } as typeof users[number]));
  setDeliverySettingsRootForTest(root);
  setDeliveryStorageRootForTest(root);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-12-14T10:00:00+08:00") });
  const messages: string[] = [];
  let stop = () => {};
  function restart() {
    stop();
    stop = startCalendarDebounce(msg => messages.push(String(msg.user_id)));
  }
  t.after(() => {
    stop();
    config.qq.users = users;
    clearDeliverySettingsForTest();
    clearDeliveryStoreForTest();
    fs.rmSync(root, { recursive: true, force: true });
  });
  restart();
  const edit = (user: string, id = "first") => appendCalendarChange(user, {
    source: "frontend", action: "complete", ownerType: "event", ownerId: "evt", title: "训练",
    deliveryId: id, before: "2026-12-14 09:00", changedAt: "2026-12-14 10:00",
  });
  return { edit, messages, restart, stop: () => stop(), tick: (ms: number) => t.mock.timers.tick(ms) };
}

test("每个用户独立计时，最后一次点击后恰好五分钟投递一次", t => {
  const { edit, tick, messages } = setup(t);
  edit("a");
  edit("b");
  tick(12345);
  edit("a", "second");
  tick(300000 - 12345);
  assert.deepEqual(messages, ["b"]);
  tick(12344);
  assert.deepEqual(messages, ["b"]);
  tick(1);
  tick(900000);
  assert.deepEqual(messages, ["b", "a"]);
});

test("重启按剩余时间恢复，修改等待时长以最后编辑时间为准，停止后取消订阅", t => {
  const { edit, tick, messages, restart, stop } = setup(t);
  edit("a");
  tick(90000);
  restart();
  tick(209999);
  assert.deepEqual(messages, []);
  tick(1);
  assert.deepEqual(messages, ["a"]);
  pendingCalendarChanges("a")!.acknowledge();
  edit("b");
  tick(40000);
  updateDeliverySettings({ calendarDebounceMinutes: 1 });
  tick(19999);
  assert.deepEqual(messages, ["a"]);
  tick(1);
  assert.deepEqual(messages, ["a", "b"]);
  edit("a");
  stop();
  edit("b");
  tick(300000);
  assert.deepEqual(messages, ["a", "b"]);
});

test("私聊领取后停止计时，处理期间新增的变更在释放后恢复", t => {
  const { edit, tick, messages } = setup(t);
  edit("a");
  const first = pendingCalendarChanges("a")!;
  const release = first.claim()!;
  tick(300000);
  edit("a", "second");
  tick(301000);
  assert.deepEqual(messages, []);
  first.acknowledge();
  release();
  assert.deepEqual(messages, ["a"]);
  const second = pendingCalendarChanges("a")!;
  assert.deepEqual(second.changes.map(c => c.deliveryId), ["second"]);
  second.claim(true)!();
  tick(900000);
  assert.deepEqual(messages, ["a"]);
});
