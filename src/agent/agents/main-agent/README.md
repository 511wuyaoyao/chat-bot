# main-agent

AgentResult 区分 reply、silent、context_only、cancelled 和 failed。reply 携带一次性送达确认函数。确认后保存最终正文和平台 ID，再检查上下文压缩。静默轮次不触发压缩。

普通聊天与 Trigger 共用主提示词和完整工具定义。普通聊天禁用 stay_silent，最终正文交给队列投递。Trigger 的执行选项控制历史读写、模型调用、工具白名单、单轮限制和强制静默。自主回复的 Trigger 可在业务操作结束后单独调用 stay_silent。

后台触发通过本轮 `prepared` 传入额外指令和受限工具执行器。有效消息以 `role: user` 写入主会话；单轮工具结果写入后不再请求模型。

真实私聊先到时，路由可通过提前合并钩子将待消费操作作为独立用户消息排在聊天文本之前。消息串行处理由 Router 的队列负责。

跨日补做时用 `get_deliveries` 按原计划日期查询，使用 `update_delivery` 完成该次并记录实际时间。前端强制静默保留点击时记录的完成时间。整组日程或任务仍由宿主工具更新。

主对话 Agent，负责理解用户意图、直接执行简单工具调用，并把复杂多步任务委派给 Exec Agent。

当前日历能力包含 Event、Task、Marker 的增删改查，以及 Reminder 的创建、查询、修改和 Top-N 优先提醒查询；Reminder 不提供独立删除工具，宿主物理删除时级联清理。不加载旧 schedule 工具。

时段记录通过 `create_record`、`get_records`、`update_record`、`delete_record` 管理已发生的行为及其来源和确认状态，不写入日历 Event。主 Agent 需要主动识别对话中足够明确的已发生行为；已核实片长时可从近似结束时刻反推开始时刻，时间精度与行为来源分开标记。

使用 `get_markers` 查询交易明细或分组收支。交易标记仅由账本插件同步维护。

`get_activity_timeline` 只读日程与本地设备观测。小米增量检查更新 Record，新增睡眠与运动可触发主 Agent 自主回复。缺少数据不能据此推断静止。
