/**
 * 时间工具函数
 * 时间解析、格式化、日期差值计算
 */

/** 格式化 ISO 时间为人类可读 */
export function formatRemindAt(iso: string): string {
  const target = new Date(iso);
  const now = new Date();
  const diffMs = target.getTime() - now.getTime();
  const diffMin = Math.round(diffMs / 60000);

  if (diffMin <= 0) return "现在";
  if (diffMin < 60) return `${diffMin}分钟后`;
  if (diffMin < 1440) {
    const h = Math.floor(diffMin / 60);
    const m = diffMin % 60;
    return m > 0 ? `${h}小时${m}分钟后` : `${h}小时后`;
  }
  const d = Math.floor(diffMin / 1440);
  return `${d}天后`;
}

/** 计算两个日期相差天数 */
export function daysBetween(a: string, b: string): number {
  const da = new Date(a.slice(0, 10));
  const db = new Date(b.slice(0, 10));
  return Math.floor((db.getTime() - da.getTime()) / 86400000);
}

/** 获取今天的日期字符串 YYYY-MM-DD */
export function todayStr(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 获取本地时间字符串 YYYY-MM-DD HH:MM */
export function nowLocal(d?: Date): string {
  const t = d || new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
}

/** 获取当前本地时间字符串 YYYY-MM-DD HH:MM:SS */
export function nowISO(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 获取当前时间戳（毫秒） */
export function nowMs(): number {
  return Date.now();
}

/** 在 YYYY-MM-DD 日期键上偏移天数，返回新的日期键。 */
export function shiftDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.slice(0, 10).split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * 在项目时间（YYYY-MM-DD 或 YYYY-MM-DD HH:mm）上偏移分钟数，返回同格式字符串。
 * 只做字段运算与本地日历换算，不引入时区语义；非法输入返回 null。
 */
export function shiftProjectMinutes(value: string, minutes: number): string | null {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/);
  if (!match) return null;
  const hasTime = match[4] !== undefined;
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4] ?? 0),
    Number(match[5] ?? 0)
  );
  if (Number.isNaN(date.getTime())) return null;
  date.setMinutes(date.getMinutes() + minutes);
  const pad = (n: number) => String(n).padStart(2, "0");
  const dayKey = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return hasTime ? `${dayKey} ${pad(date.getHours())}:${pad(date.getMinutes())}` : dayKey;
}
