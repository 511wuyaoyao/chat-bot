// 从本地镜像识别新增睡眠和运动，先持久化待处理项，再写入 Record 和唤醒主 Agent。
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { readRecords, upsertDeviceRecords } from "../schedule_tools/output";
import { candidate } from "./record-sync";

export interface HealthNotice {
  userId: string; activity: string; start: string; end: string;
  valid(): boolean; startInference(): void; finish(): void;
}

type Alert = { ref: string; expires: number; activity: string; start: string; end: string };
type Row = { family: string; key: string; ts: number; value: string };

export class Inbox {
  private closed = false;
  private queued = new Set<string>();
  constructor(private userId: string, private root: string, private emit: (notice: HealthNotice) => void) {}
  close() { this.closed = true; }

  private open() {
    const db = new DatabaseSync(path.join(this.root, "mihealth.db"));
    db.exec("PRAGMA busy_timeout=5000");
    return db;
  }

  reconcile() {
    if (this.closed) return;
    const db = this.open();
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS watch_seen(ref TEXT PRIMARY KEY, snapshot TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS hk_alert(ref TEXT PRIMARY KEY,expires INTEGER,activity TEXT,start TEXT,end TEXT,done INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS watch_pending(ref TEXT PRIMARY KEY, payload TEXT NOT NULL);
      `);
      const initialized = !!db.prepare("SELECT 1 FROM watch_seen WHERE ref='baseline'").get();
      const rows = db.prepare("SELECT family,key,ts,value FROM dedup WHERE (family='fitness' AND key='sleep') OR family='sport' ORDER BY ts").all() as unknown as Row[];
      const seen = db.prepare("SELECT snapshot FROM watch_seen WHERE ref=?");
      const save = db.prepare("INSERT OR REPLACE INTO watch_seen VALUES(?,?)");
      const pending = db.prepare("INSERT OR REPLACE INTO watch_pending VALUES(?,?)");
      const notify = db.prepare("INSERT OR IGNORE INTO hk_alert(ref,expires,activity,start,end) VALUES(?,?,?,?,?)");
      const records = readRecords(this.userId);
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const row of rows) {
          const input = candidate(row);
          if (!input?.sourceRef || !input.endAt || !input.startAt) continue;
          const ref = input.sourceRef;
          const previous = seen.get(ref);
          const snapshot = JSON.stringify(input);
          if (previous?.snapshot === snapshot) continue;
          const prefix = "mihealth:" + row.family + ":" + row.key + ":";
          const old = records.find(r => r.origin === "device_observed" &&
            (r.sourceRef === ref || (r.sourceRef?.startsWith(prefix) && r.startAt === input.startAt)));
          if (old) input.sourceRef = old.sourceRef;
          save.run(ref,snapshot);
          pending.run(input.sourceRef!,JSON.stringify(input));
          const end = Date.parse(input.endAt.replace(" ","T") + "+08:00");
          const expires = end + (input.category === "sleep" ? 60 : 30) * 60000;
          if (initialized && !old && !previous && end <= Date.now() && expires > Date.now())
            notify.run(ref,expires,input.activity,input.startAt,input.endAt);
        }
        save.run("baseline","1");
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
      const jobs = db.prepare("SELECT payload FROM watch_pending").all();
      if (jobs.length) {
        upsertDeviceRecords(this.userId,jobs.map(j=>JSON.parse(String(j.payload))));
        db.exec("DELETE FROM watch_pending");
      }
      this.dispatch(db);
    } finally { db.close(); }
  }

  private dispatch(db: DatabaseSync) {
    const alerts = db.prepare("SELECT * FROM hk_alert WHERE done=0 AND expires>?").all(Date.now()) as unknown as Alert[];
    for (const a of alerts) {
      if (this.queued.has(a.ref)) continue;
      const finish = () => {
        if (this.closed || !this.queued.has(a.ref)) return;
        const writer = this.open();
        try { writer.prepare("UPDATE hk_alert SET done=1 WHERE ref=?").run(a.ref); }
        finally { writer.close(); }
        this.queued.delete(a.ref);
      };
      const valid = () => !this.closed && Date.now() < a.expires && readRecords(this.userId).some(r =>
        r.sourceRef === a.ref && r.origin === "device_observed" && r.verificationStatus === "confirmed" &&
        r.startAt === a.start && r.endAt === a.end);
      this.queued.add(a.ref);
      try {
        if (!valid()) { finish(); continue; }
        this.emit({ userId: this.userId, activity: a.activity, start:a.start, end:a.end,
          valid, startInference: finish, finish });
      } catch (e) { this.queued.delete(a.ref); throw e; }
    }
  }
}
