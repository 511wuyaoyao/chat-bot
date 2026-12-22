/** 同进程日历变更通知。操作日志是事实来源，通知仅用于更新定时器。 */
import { logger } from "../../../utils/output";

// 不指定用户表示全局等待时间变化。前端追加时携带操作时间，避免反复读取整批日志。
type Listener = (userId?: string, editedAt?: number) => void;
const listeners = new Set<Listener>();

export function onCalendarChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyCalendarChange(userId?: string, editedAt?: number): void {
  for (const listener of listeners) {
    try {
      listener(userId, editedAt);
    } catch (error) {
      logger.error("日历变更通知处理失败", { userId, error: String(error) });
    }
  }
}
