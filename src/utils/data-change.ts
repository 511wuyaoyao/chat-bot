/** 同进程数据变更通知，只传受影响的用户与数据范围，数据仍从持久化存储读取。 */
import { logger } from "./logger";

type Listener = (userId: string | undefined, area: "schedule" | "record" | "accounting" | "settings") => void;
const listeners = new Set<Listener>();

export function onDataChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyDataChange(...args: Parameters<Listener>): void {
  for (const listener of listeners) {
    try { listener(...args); }
    catch (error) { logger.error("数据变更通知失败", { error: String(error) }); }
  }
}
