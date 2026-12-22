/**
 * 当前时间上下文
 */

import { nowLocal } from "../../utils/time-utils";

export function timeContext(): string {
  const now = new Date();
  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  return `当前时间：${nowLocal(now).slice(0, 16)}，${weekdays[now.getDay()]}`;
}
