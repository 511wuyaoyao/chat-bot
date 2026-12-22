// 用真实 SQLite 和隔离 Record 目录验证小米轮询、恢复、去重和触发策略。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Inbox, type HealthNotice } from "../src/tools/health_tools/inbox";
import { clearRecordStorageRootForTest, setRecordStorageRootForTest, readRecords, updateRecord } from "../src/tools/schedule_tools/output";

test("旧镜像静默建基线，新增睡眠和运动仅触发一次，重启恢复待处理项",t=>{
  const root = fs.mkdtempSync(path.resolve("data","watch-test-"));
  const db = new DatabaseSync(path.join(root,"mihealth.db"));
  const notices: HealthNotice[]=[];
  const create = () => new Inbox("fixture",root,item=>notices.push(item));
  let inbox = create();
  t.after(()=>{ inbox.close(); db.close(); clearRecordStorageRootForTest(); fs.rmSync(root,{recursive:true,force:true}); });
  setRecordStorageRootForTest(root);
  db.exec("CREATE TABLE dedup(family TEXT,key TEXT,ts INTEGER,value TEXT, PRIMARY KEY(family,key,ts))");
  const end = Math.floor(Date.now()/1000)-120;
  const add = (key:string,time:number,duration=600) =>
    db.prepare("INSERT OR REPLACE INTO dedup VALUES(?,?,?,?)")
      .run(key==="sleep"?"fitness":"sport",key,time,JSON.stringify({start_time:time-duration,end_time:time}));
  add("sleep",end-1800);
  inbox.reconcile();
  assert.equal(notices.length,0);
  add("sleep",end);
  add("outdoor_riding",end);
  add("indoor_running",end-7200);
  inbox.reconcile();
  inbox.reconcile();
  assert.equal(readRecords("fixture").length,4);
  assert.equal(notices.length,2);
  const ride=notices.find(n=>n.activity==="户外骑行")!;
  assert.ok(ride.valid());
  ride.startInference();
  ride.finish();
  inbox.close();
  inbox=create();
  inbox.reconcile();
  assert.equal(notices.length,3);
  const sleep=notices[2];
  assert.equal(sleep.activity,"睡眠");
  const rec=readRecords("fixture").find(r=>r.sourceRef==="mihealth:fitness:sleep:"+end)!;
  updateRecord("fixture",rec.id,{verificationStatus:"rejected"});
  assert.equal(sleep.valid(),false);
  sleep.finish();
  add("sleep",end,900);
  inbox.reconcile();
  assert.equal(notices.length,3);
  assert.equal(readRecords("fixture").find(r=>r.id===rec.id)?.verificationStatus,"rejected");
});
