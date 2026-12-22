// 每用户串行检查小米水位增量。只处理本地观测差异，不启动 HTTP 服务。
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { config } from "../../config/output";
import { logger } from "../../utils/output";
import { Inbox, type HealthNotice } from "./inbox";

const minute = 60_000;
const statuses = new Map<string, "checking" | "synced" | "failed" | "catching_up">();
export function watchStatus(userId: string) { return statuses.get(userId) ?? "unconfigured"; }

function configured(id: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return false;
  const file = path.resolve("data",id,"config","mihealth.json");
  if (!fs.existsSync(file)) return false;
  const settings = JSON.parse(fs.readFileSync(file,"utf8"));
  return settings.enabled !== false && !!settings.account && !!settings.password;
}

function scan(id: string, signal: AbortSignal) {
  const python = path.resolve("tools","mihealth-api",".venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return new Promise<boolean>((resolve,reject) => {
    const child = spawn(python,["-X","utf8",path.resolve("scripts","mihealth-sync.py"),id,"--watch"],
      { stdio:"ignore", windowsHide:true, timeout: 2 * minute, signal });
    child.once("error",reject);
    child.once("close",code => {
      if (code === 0 || code === 3) resolve(code === 3);
      else reject(new Error("watch failed"));
    });
  });
}

export function startMiHealthSync(emit: (notice: HealthNotice) => void) {
  const controller = new AbortController();
  const signal = controller.signal;
  const workers = new Map<string, { inbox: Inbox; timer?: NodeJS.Timeout }>();
  for (const {id} of config.qq.users) {
    if (workers.has(id)) continue;
    const root = path.resolve("data",id,"health","mihealth");
    const worker: { inbox: Inbox; timer?: NodeJS.Timeout } = { inbox:new Inbox(id,root,emit) };
    workers.set(id,worker);
    let first = true;
    const tick = async () => {
      const started = Date.now();
      let interval = 5 * minute;
      try {
        if (!configured(id)) { statuses.delete(id); return; }
        statuses.set(id,"checking");
        // 已有镜像先建立静默基线并恢复上轮中断的待处理项。
        if (first && fs.existsSync(path.join(root,"mihealth.db"))) worker.inbox.reconcile();
        first = false;
        const more = await scan(id,signal);
        if (signal.aborted) return;
        worker.inbox.reconcile();
        statuses.set(id,more ? "catching_up" : "synced");
        if (more) interval = 15000;
      } catch {
        if (signal.aborted) return;
        statuses.set(id,"failed");
        interval = 30 * minute;
        logger.warn("小米增量同步失败，30 分钟后重试", {userId:id});
      } finally {
        if (!signal.aborted) worker.timer = setTimeout(tick,Math.max(1000,started+interval-Date.now()));
      }
    };
    void tick();
  }
  return () => {
    controller.abort();
    for (const worker of workers.values()) { clearTimeout(worker.timer); worker.inbox.close(); }
    statuses.clear();
  };
}
