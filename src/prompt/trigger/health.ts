// 将已核实的新增设备时段压缩成主 Agent 的可选回复触发消息。
export function buildHealthPrompt(item: { activity: string; start: string; end: string }) {
  return `小米运动健康新增已确认的 Record：${item.activity}，${item.start} 至 ${item.end}（设备估计时段）。
这项行为已经发生，无需重复登记。主动查询相关日期的 Delivery，按完成条件匹配并处理对应实例。检查这项事实是否触发用户约定，处理后再决定是否回复。无需告知时调用 stay_silent。`;
}
