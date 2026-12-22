# scheduler

公开内部私聊消息构造器供小米健康事件入队，Record 不加入日程交付扫描。

日历日志负责持久化与合并，Router Trigger 管理防抖定时器。主动对话选择静默时清除待发项。模型请求由 Agent 逐轮重试，待发箱只重发缓存正文。推理已经开始但没有生成正文的异常项记录错误后移出，避免重复执行工具。

Event、Task 与 Marker 的主动对话先写入按用户隔离的待发箱，再登记领域领取并入队。平台返回消息 ID 后清除待发记录。无回执时从入队起按一分钟、两分钟的间隔重试，共最多三次，受原新鲜度窗口和宿主状态约束。重启按持久化的下次尝试时间恢复，已有正文时跳过模型。平台接受后回执丢失仍可能重复发送。

`calendar-debounce.ts` 订阅进程内日历变更。前端操作写入后，按用户重置一次性定时器。到期读取待消费变更并附上 Trigger 批次版本；批次领取位于 `trigger/calendar.ts`。空闲期间不轮询日历变更。

私聊领取批次时取消计时，释放时按最新游标检查期间新增的操作。服务启动、身份配置重载或防抖设置变更时，按日志中的最后编辑时间恢复剩余等待时间。停止时取消订阅并清除定时器。到点提醒仍由独立的交付扫描器处理。

主动调度目录，负责按 personId 轮询定时任务并把到期任务转换成内部私聊消息入队。

## 职责

- `proactive.ts`：按当前 `config.qq.users` 启动每个 person 的定时任务轮询（旧提醒兼容通道）。
- `internal-message.ts`：构造入队的内部私聊消息（`buildSystemMessage(userId, prompt, senderNickname)`）；主动对话用「系统扫描」署名，旧轮询沿用「系统轮询」。
- `delivery-scanner.ts` 在启动、用户日程写入、交付窗口变化及到点时对账。各用户保留下一次日程开始或结束、任务截止、主动标记或午夜中最早的时间。所有用户共享一个一次性定时器。到点批量提交逾期事项，主动对话仍独立入队。
  同一轮对所有带明确时刻的 Event / Task 终极提醒产生系统通知候选，`desktop-notifier.ts` 调用独立 Windows App SDK 程序发送原生 Toast；按 person 与 Delivery ID 持久去重，后台运行时不依赖网页是否打开。只提示计划时刻后两分钟内的实例，旧积压和全天实例不补发。通知发送器缺失或失败会记录错误，不改变 Delivery 状态；运行前需构建 `tools/desktop-toast/Toast.csproj`。
  通知命令按行发送 JSON，非 ASCII 字符统一转义，避免 Windows 控制台代码页破坏中文或按钮文案。发送器在后台扫描器存活期间保持运行。Toast 的对勾按钮通过回调调用与日历详情相同的 `setHomeDeliveryCompletion(..., true)`，同步非周期宿主状态。关闭动作只移除系统通知，扫描器停止时关闭发送器。
  领域扫描同时对账非周期 Task 的完成状态，补齐历史上已完成交付但仍为 `pending` 的 Task。
  同一次操作的多次落盘在微任务中合并。身份配置重载后重建调度。
- 通过 `schedule_tools/output.ts` 提供的入口驱动旧提醒与交付扫描；不直接操作存储与状态机。
- 身份配置热更新后，上层会停止旧轮询并重新调用 `startProactive`，避免新增 person 无轮询、删除 person 仍轮询。
- 旧 schedule Agent 工具已经移除；本目录暂时只维持已有提醒数据的兼容轮询，不再要求 Agent 调用旧工具写回状态。全局 `system_proactive` 条目已停用，主动对话改由条目级 `proactiveChat` 接管。

## 交付扫描的边界

- 逾期状态按实例边界对账：Task 到截止时间、Event 到实例结束时间后进入「已提交」；全天事项在次日进入。扫描也会纠正旧规则过早提交的实例。主动对话领取只写 `proactiveClaimedAt`，不改变交付状态。
- **主动对话部分：本目录是唯一发送方。** 领域层（`scan-deliveries.ts`、`marker/proactive-fire.ts`）只返回「待发言事项」，扫描器用 `buildProactiveChatPrompt` 拼出提示词后以内部私聊入队。
  - **新鲜度窗口**：只有本轮刚领取且实例时间落在 30 分钟 内（date-only 实例当天任意一轮）才发言；停机积压、历史补齐出的旧实例静默处理，只计入 `proactiveSuppressed`，不补发。
  - 先持久化待发项再登记领取，重启时只恢复仍有效的待发项。
  - Marker 没有交付状态可依赖，用 `marker/marker-fires.json` 台账记录「已开口的实例」（保留今天+昨天）；台账写失败则本轮不发言，下一轮重试。
  - 最新 Delivery 状态机的完整说明见 `tools/schedule_tools/delivery/README.md`。
- 与旧 `schedule_engine` 轮询并存，互不修改对方的数据文件。

## 约定

- 定时任务归档使用内部 `personId`，不使用外部平台账号 ID。
- 主动消息只构造内部消息；实际发送目标由 `Platform` 按该 person 的 `primaryAccount` 解析。
