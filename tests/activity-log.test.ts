/** 验证电脑活动诊断日志的滚动过期、会话诊断及隐私边界。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../src/utils/output";
import { ActivityRecorder, classifyProcess } from "../src/tools/activity_tools/output";

test("同小时逐条过期，无新事件也清理，重启清掉停机时过期的行", t => {
  const now = Date.UTC(2026, 11, 19, 23, 1);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const dir = fs.mkdtempSync(path.resolve("activity-log-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "events-" + Math.floor(now / 3600000) + ".jsonl");
  const journal = logger.rollingDay(dir);
  journal.write("first");
  t.mock.timers.tick(1000);
  journal.write("second");
  t.mock.timers.tick(86400000 - 1001);
  assert.match(fs.readFileSync(file, "utf8"), /first/);
  t.mock.timers.tick(1);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).event, "second");
  journal.close();
  t.mock.timers.tick(1000);
  logger.rollingDay(dir).close();
  assert.equal(fs.existsSync(file), false);
});

test("参考库切出、恢复、短会话丢弃与写入都有依据，排除标题与路径", () => {
  const events: string[] = [];
  const recorder = new ActivityRecorder("test", { write() {} }, undefined, undefined, undefined,
    (event, details) => {
      events.push(event);
      assert.doesNotMatch(JSON.stringify(details), /PRIVATE/);
    });
  function send(seconds: number, executable: string) {
    const snapshot = { executable, observedAt: new Date(seconds * 1000).toISOString(),
      windowTitle: "PRIVATE video", path: "C:/PRIVATE/" + executable, isForeground: true };
    recorder.ingest(snapshot, classifyProcess(snapshot));
  }
  send(0, "grimorio.exe");
  send(100, "qq.exe");
  send(120, "grimorio.exe");
  send(130, "blender.exe");
  recorder.flush(new Date(730000).toISOString(), "lock");
  assert.deepEqual(events, ["foreground", "session_started", "foreground", "grace_started",
    "foreground", "resumed", "foreground", "grace_started", "session_started", "discarded_too_short", "write_completed"]);
});
