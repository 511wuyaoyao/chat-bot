/**
 * 验证设备观测同步为时段记录时的跨日映射、重复同步去重和人工状态保留。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { materializeMiHealthRecords } from "../src/tools/health_tools/record-sync";
import {
  clearRecordStorageRootForTest, readRecords, setRecordStorageRootForTest, updateRecord,
} from "../src/tools/schedule_tools/output";

const USER = "device-fixture";

test("睡眠与运动写入前端快照所用的 Record 文件，重复同步保留确认状态", (t) => {
  const parent = path.resolve(process.cwd(), "tests", ".tmp");
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, "mihealth-record-"));
  t.after(() => {
    clearRecordStorageRootForTest();
    fs.rmSync(root, { recursive: true, force: true });
  });
  setRecordStorageRootForTest(root);
  const dbDir = path.join(root, USER, "health", "mihealth");
  fs.mkdirSync(dbDir, { recursive: true });
  const db = new DatabaseSync(path.join(dbDir, "mihealth.db"));
  db.exec("CREATE TABLE dedup(family TEXT, key TEXT, ts INTEGER, value TEXT)");
  const insert = db.prepare("INSERT INTO dedup(family,key,ts,value) VALUES(?,?,?,?)");
  const sleepStart = Date.parse("2026-10-16T23:40:00+08:00") / 1000;
  const sleepEnd = Date.parse("2026-10-17T07:20:00+08:00") / 1000;
  const rideStart = Date.parse("2026-10-17T22:53:00+08:00") / 1000;
  insert.run("fitness", "sleep", sleepEnd, JSON.stringify({ bedtime: sleepStart, device_wake_up_time: sleepEnd }));
  insert.run("sport", "outdoor_riding", rideStart, JSON.stringify({ start_time: rideStart, duration: 1053 }));
  insert.run("fitness", "steps", rideStart, JSON.stringify({ steps: 20 }));
  db.close();

  assert.deepEqual(materializeMiHealthRecords(USER, root), { created: 2, updated: 0 });
  const first = readRecords(USER);
  assert.deepEqual(first.map((record) => record.activity), ["睡眠", "户外骑行"]);
  assert.deepEqual(first.map((record) => record.category), ["sleep", "exercise"]);
  assert.equal(first[0].startAt, "2026-10-16 23:40");
  assert.equal(first[0].endAt, "2026-10-17 07:20");
  assert.ok(first.every((record) => record.origin === "device_observed" && record.verificationStatus === "confirmed"));
  assert.ok(fs.existsSync(path.join(root, USER, "schedule", "life_record", "records.json")));

  updateRecord(USER, first[0].id, { verificationStatus: "unverified" });
  updateRecord(USER, first[1].id, { verificationStatus: "rejected" });
  assert.deepEqual(materializeMiHealthRecords(USER, root), { created: 0, updated: 1 });
  const repeated = readRecords(USER);
  assert.deepEqual(repeated.map((record) => record.id), first.map((record) => record.id));
  assert.deepEqual(repeated.map((record) => record.verificationStatus), ["confirmed", "rejected"]);

  const corrected = new DatabaseSync(path.join(dbDir, "mihealth.db"));
  corrected.prepare("UPDATE dedup SET value=? WHERE family='fitness' AND key='sleep'").run(
    JSON.stringify({ bedtime: sleepStart - 600, device_wake_up_time: sleepEnd })
  );
  corrected.close();
  assert.deepEqual(materializeMiHealthRecords(USER, root), { created: 0, updated: 1 });
  const afterCorrection = readRecords(USER);
  assert.equal(afterCorrection[0].startAt, "2026-10-16 23:30");
  assert.equal(afterCorrection[0].verificationStatus, "confirmed");
  assert.equal(afterCorrection[1].verificationStatus, "rejected");
});
