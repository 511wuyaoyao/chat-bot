# schedule

`marker.ts` 维护普通标记的写入说明和 `get_markers` 的统一查询定义，说明交易只读、时间筛选、明细字段、收支汇总、同步状态和分页语义。

`update_delivery` 的 `complete` 可以附带定时日程或任务的实际时间。`correct_actual_time` 只校准已完成的定时日程或任务，时间精度区分明确时间和推断。

实例查询与单次更新的工具定义由 `reminder.ts` 提供，约束 Agent 使用已查询到的交付 ID，区分实例动作和宿主修改。

Event、Task、Marker、Reminder 和 Record 的模型可见工具定义，各文件对应一个日程职责域。`reminder.ts` 同时提供 Main / Exec 共用的提醒模型选择说明：自动创建的默认 Reminder 只关联终极 Delivery；只要 Event / Task 有事前提醒价值就应配置语义 Reminder，完全没有事前提醒必要时不配置。进展跟进周期不等于事项重复周期；`flexDays`、`escalationFactor`、`urgencyMultiplier` 的取值和影响只在 `create_reminder` / `update_reminder` 的工具参数描述中说明，不在工具包规则中展开。普通 Event 的单纯提前提醒当前缺少适配模型。查询只暴露已配置的语义 Reminder，优先按 ID 定点定位，也可按宿主精确标题查找；全量查询结果可能被截断。优先提醒查询会更新进入结果的实例的下轮排序，不表示已安排发送。
