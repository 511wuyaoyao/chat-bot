/** 验证前台事件驱动的会话计时与可配置宽限期。 */
import test from "node:test";
import assert from "node:assert/strict";
import { ActivityRecorder, classifyProcess, type ActivitySession } from "../src/tools/activity_tools/output";

function setup(grace?: () => number, minimum?: () => number) {
  const saved: ActivitySession[] = [];
  const recorder = new ActivityRecorder("test", { write(_, session) { saved.push(session); } }, grace, undefined, minimum);
  function send(seconds: number, executable = "codm.exe") {
    const snapshot = { observedAt: new Date(seconds * 1000).toISOString(), executable, isForeground: true };
    recorder.ingest(snapshot, classifyProcess(snapshot));
  }
  send(0);
  return { recorder, saved, send };
}

test("切到 QQ 再到 Edge 不重置倒计时，无后续事件也按首次切出结算", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { send, saved } = setup();
  send(600, "qq.exe");
  t.mock.timers.tick(60_000);
  send(660, "msedge.exe");
  t.mock.timers.tick(29_999);
  assert.equal(saved.length, 0);
  t.mock.timers.tick(1);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].foregroundSeconds, 600);
  assert.equal(saved[0].endAt, new Date(600000).toISOString());
});

test("未知应用切出 89 秒后返回，取消计时且剔除空档", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { send, saved } = setup();
  send(600, "unknown.exe");
  send(689);
  t.mock.timers.tick(90000);
  assert.equal(saved.length, 0);
  send(700, "blender.exe");
  assert.equal(saved.length, 0);
  t.mock.timers.tick(90000);
  assert.equal(saved[0].foregroundSeconds, 611);
});

test("到期时即使定时回调延迟，返回也另开会话", () => {
  const { send, saved, recorder } = setup();
  send(600, "qq.exe");
  send(690);
  assert.equal(saved.length, 1);
  assert.equal(recorder.flush(), undefined);
});

test("修改配置只影响下一次切出，0 秒立即结算", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let grace = 15;
  const { send, saved } = setup(() => grace);
  send(600, "qq.exe");
  grace = 0;
  t.mock.timers.tick(14999);
  assert.equal(saved.length, 0);
  t.mock.timers.tick(1);
  assert.equal(saved.length, 1);
  send(620);
  send(1220, "qq.exe");
  assert.equal(saved.length, 2);
});

test("最短时长在结算时读取，切出空档不计入门槛", () => {
  let minutes = 10;
  const { send, saved, recorder } = setup(undefined, () => minutes);
  send(30, "qq.exe");
  send(100);
  minutes = 1;
  send(130, "blender.exe");
  send(189, "qq.exe");
  send(210);
  recorder.flush();
  assert.equal(saved[0].foregroundSeconds, 60);
  assert.equal(saved.length, 1);
});

test("使命召唤两个进程共享会话，短暂切到编辑器不切碎，手游独立", () => {
  const { send, saved, recorder } = setup();
  send(600, "cod.exe");
  send(700, "cod25-cod.exe");
  send(900, "Code.exe");
  send(904, "cod.exe");
  send(1204, "msedge.exe");
  recorder.flush();
  assert.deepEqual(saved.map(s => s.foregroundSeconds), [600, 600]);
  assert.match(saved[1].app.displayName, /Black Ops 7/);
});

test("锁屏补齐最后一段，未满十分钟不向上取整写入", () => {
  assert.equal(setup().recorder.flush(new Date(599999).toISOString()), undefined);
  assert.equal(setup().recorder.flush(new Date(600000).toISOString())?.foregroundSeconds, 600);
});
