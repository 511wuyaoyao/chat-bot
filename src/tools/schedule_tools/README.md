# schedule_tools

主动对话扫描在登记领取前调用调度层提供的待发箱写入函数，并报告仍有效的实例供重试核对。领取与平台发送确认独立。

按是否承载用户目标区分事项与标记。

- 事项组（Event、Task）承载目标。Event 表达要安排的时段，Task 表达要完成的目标和截止时间。
- 标记组（Record、Reminder）没有独立的完成目标。Record 标记已发生的活动时段，Reminder 标记何时需要提醒用户关注关联事项。

Marker 另用于标记日期或时刻。Delivery 保存某次实例的交付状态。确认完成不额外生成 Record。

详情页和逾期列表通过 `changeDeliveryCompletion` 立即记录定时 Event 和 Task 的实际时间。聊天工具可传入明确或推断的实际时间。

`calendarUserMessage` 把已执行操作的结果合并为用户消息，包含总数及最近 100 项的计划、操作时间和已有的实际时间与精度。`onCalendarChange` 通知调度器更新计时，`unreviewedCalendarChanges` 返回尚未审阅的有效操作，`claimCalendarReview` 出队时核验静默期和批次，仅允许用明确时间校准仍保留本次点击推断值的单次完成。私聊与后台共用游标。日历领域不调用 Agent。

`delivery-actions.ts` 为前端和 Agent 统一执行实例完成、撤销、推迟及宿主同步。`delivery-tools.ts` 提供 `get_deliveries` 和 `update_delivery`，由提醒工具入口注册。周期实例可单独跳过，整组结束仍属于宿主操作。
周期实例还可明确记录本次 `未完成`，作为独立终态归档；这个结果不会改写后续周期规则。前端和 Agent 都通过交付操作入口写入，日历操作摘要会交给主 Agent。

日历通过 `changeDeliverySchedule` 按终极交付定位宿主。推迟只改对应实例并换发交付，保留事件时长及后续周期。结束整个周期沿用宿主完成流程，关闭所有交付并停止续建。

日历、时段记录与提醒工具目录，负责把 Agent 或人类入口的调用转换为 Event、Task、Marker、Record、Reminder 和 ReminderDelivery 的领域操作。

当前处于提醒系统向日历系统迁移阶段：Event、Task、Marker 的增删改查工具已经替换旧 schedule 工具；Reminder 提供独立的创建、查询和修改工具，宿主物理删除时级联删除对应 Reminder。终极提醒（ReminderDelivery）已实现生成、存储、状态机与到期扫描。`schedule_engine/` 暂时只保留旧数据轮询能力，不再向 Agent 提供工具。新日历的桌面通知和按条目开启的主动对话由调度器驱动。

`output.ts` 对外提供 Event、Task、Marker 的只读列表入口，以及 Reminder 的配置类、Agent 工具与宿主级联删除入口；Record 通过独立边界暴露已发生活动的增删改查与设备观测批量写入，供 mihealth 同步使用。旧 `schedule_engine/` 仅暴露轮询器启停入口，存储与状态机函数保持目录内部能力。

## 目标领域结构

| 目录 | 职责 | 核心问题 |
|---|---|---|
| `event/` | 管理由多条简单时间规则组合的日程事件 | 同一事项按哪些时间规则发生？ |
| `task/` | 管理需要完成的任务 | 什么事情需要完成？ |
| `marker/` | 管理标在日期或具体时刻上的客观事实 | 哪个日期发生了什么？ |
| `record/` | 供模型推断用户行为的时间段标记，与 Marker 同属标记 | 哪段时间发生了什么？依据是什么？ |
| `reminder/` | 管理依附于 Event 或 Task 的发牌器 | 应该在什么时间释放哪些 Delivery？ |
| `delivery/` | 管理每一条提醒工作项的提交和结束状态 | 某条提醒是否已经提交或结束？ |
| `schedule_engine/` | 旧提醒数据的兼容轮询 | 旧提醒系统如何继续运行？ |

基础数据结构分别定义在：

- [`types.ts`](./types.ts)：Event 与 Task 共用的 `TimeRule` 和 `Urgency`。
- [`event/types.ts`](./event/types.ts)
- [`task/types.ts`](./task/types.ts)
- [`marker/types.ts`](./marker/types.ts)
- [`record/types.ts`](./record/types.ts)
- [`reminder/types.ts`](./reminder/types.ts)
- [`delivery/types.ts`](./delivery/types.ts)

领域关系：

```text
Schedule
├── Event
│   └── Reminder → ReminderDelivery[]
├── Task
│   └── Reminder → ReminderDelivery[]
├── Marker
└── Record
```

Reminder 在业务归属上是 Event 或 Task 的组成部分，不作为脱离宿主的独立日程存在。每个 Event 或 Task 创建时都创建对应 Reminder，由 Reminder 为各个 occurrence 释放普通或终极 Delivery。Marker 与 Record 都不创建 Reminder，也不生成 Delivery。

## 目标数据目录

每个用户继续使用可直接查看和备份的 JSON 文件，不引入数据库：

```text
data/<personId>/schedule/
├── event/
│   └── events.json
├── task/
│   └── tasks.json
├── marker/
│   └── markers.json
├── record/
│   └── records.json
├── reminder/
│   └── reminders.json
└── delivery/
    ├── pending.json
    └── history/
        └── YYYY-MM.json
```

- Event 和 Task 分开保存，避免时间占用语义与完成状态相互污染。
- Event 的单条重复规则只表示固定间隔的单一序列；Task 和 Marker 的 RRULE 规则目前仍保留各自原有约束。
- Reminder 独立保存在 `reminders.json`，通过 `ownerType + ownerId` 单向关联宿主；Event/Task 不嵌入 Reminder 结构。
- “未提交”或“已提交”的 Delivery 保存在 `pending.json`，“已完成”“已跳过”或“已取消”后按计划月份归档。
- 所有日期和时间统一由 `src/utils/time-utils.ts` 生成、解析和比较，schedule 数据不维护额外的时间配置。
- 所有 JSON 写入最终应通过统一存储边界串行执行，并采用临时文件替换，避免并发覆盖或半写入。

## 当前工具

- `event/create-event.ts`：创建 Event，随后同步窗口内终极提醒。
- `event/get-events.ts`：默认读取当前用户未完成的 Event，可按状态及实际发生日期区间筛选；不展开规则实例。
- `event/update-event.ts`：局部修改 Event；替换时间规则、修改状态或清除可选字段，并按需取消失效交付。
- `event/delete-event.ts`：按 ID 永久删除整个 Event，并取消其未结束的终极提醒。
- `register-event-tools.ts`：把上述四个工具注册到全局工具目录。
- `task/create-task.ts`：创建 Task，并通过内部工具创建对应默认 Reminder。
- `task/complete-task.ts`：桌面确认终极交付后，按全部非周期实例的完成状态同步 Task 业务状态。
- `task/get-tasks.ts` / `task/update-task.ts` / `task/delete-task.ts`：Task 的条件读取、局部修改与物理删除。
- `register-task-tools.ts`：注册上述四个 Task 工具；自动创建默认 Reminder 的内部工具不在此注册。
- `register-reminder-tools.ts`：注册 `create_reminder`、`get_reminders`、`update_reminder`、`get_top_reminders`；查询可按 Reminder ID、宿主 ID 或宿主精确标题定位；无独立删除工具，删除宿主时由存储层清理 Reminder。
- `reminder/get-top-reminders.ts`：查询当前最高分的 n 份有效语义提醒，并记录进入结果的实例以刷新下一轮排序；不更改 Delivery 状态。
- `reminder/filter/` 与 `reminder/score-reminder.ts`：先排除禁用、完成、取消和逾期事项，再调用已配置的两条语义曲线并直接相加；尚未接入实际发送。
- `marker/create-marker.ts`：创建只有日期事实的 Marker，不创建 Reminder，也不生成交付。
- `marker/get-markers.ts` 统一查询普通标记和只读交易标记，支持明细、筛选、分页和交易分组统计。`marker/update-marker.ts` 和 `marker/delete-marker.ts` 仅对普通标记开放。
- `query.ts`：三个 get 工具共用的日期区间校验和重复规则存在性判断；只做查询，不修改存储。
- `register-marker-tools.ts`：把上述四个 Marker 工具注册到全局工具目录。
- `record/`：已发生活动的独立 JSON 存储、校验与增删改查；`category` 区分睡眠、正式运动和其他行为，`activity` 保留具体名称；不生成 Reminder，只参与周历视觉避让，不占用计划时段。
- `register-record-tools.ts`：把四个 Record 工具注册到全局工具目录。
- `marker/marker-fire-store.ts`：marker 主动对话的触发台账（`marker-fires.json`，保留今天+昨天），避免重启重复发言。
- `marker/proactive-fire.ts`：收集开启 `proactiveChat` 的 marker 到点待发言事项；先把窗口内候选全部登记，再只为最新一条产出。
- `delivery/delivery-store.ts`：终极提醒的存储、范围查询、状态机与按月归档。
- 宿主标记为 `completed` 时，待处理和已取消的终极提醒转为「已完成」，「已跳过」保持不变，滑动窗口不再为该宿主续杯；`cancelled` 宿主的未结束交付才转为「已取消」。
- `delivery/sync-ultimate-deliveries.ts`：单个宿主的窗口内幂等生成与失效取消。
- `scan-deliveries.ts`：每用户扫描入口，供 `src/scheduler/` 在写入、换日或时间边界到达时调用；按 Task 截止时间、Event 实例结束时间推进已提交，全天事项在日期过去后推进；同时独立领取到点主动对话并返回 `proactiveFires`，领域层不发送消息。
- 同一扫描入口另返回带时刻、刚到计划时间的 `desktopFires`，不受宿主 `proactiveChat` 设置影响；领域层只提供候选，不直接显示 Windows 通知。
- 扫描同时对账旧数据：非周期 Task / Event 的全部终极交付若已完成而宿主仍为 `pending` / `confirmed`，会补齐为 `completed`；周期宿主的单次完成不结束系列。

## 迁移边界

- Event、Task、Marker、Record 都已实现独立增查改删和 JSON 持久化，对应工具已提供给 Main Agent 和 Exec Agent。
- 旧 `add_schedule`、`update_schedule`、`delete_schedule`、`query_schedules` 已删除，不再注册或注入任何 Agent。
- 终极提醒的生成窗口与合并等待时间保存在 `data/delivery-settings.json`，由前端「设置」页读写（默认窗口 30 天、合并等待 5 分钟）。
- 交付状态由 `src/scheduler/` 根据下一次时间边界调度，在实例结束后推进「未提交 → 已提交」；前端逾期卡片确认「已提交 → 已完成」，实例弹窗可在「未提交 / 已提交」与「已完成」之间切换，撤销后恢复原提交状态。
- 后续迁移时，Agent 工具只调用领域公开边界，不直接读写 `schedule/` 下的 JSON。
- 到期扫描由调度层驱动，领域层负责生成和更新 Delivery，并产出「待发言事项」；入队发送由 `src/scheduler/` 完成（旧 `system_proactive` 条目已停用，其存档保留以便回滚）。
- 条目级主动对话由 Event / Task / Marker 的 `proactiveChat` 布尔字段控制：只在 `true` 时落盘，方向由宿主 `description` 引导。
- 旧 `ScheduleEntry` 迁移完成前，`schedule_engine/` 只管理旧提醒数据；新旧存储不得同时写入同一条提醒。
- 日历与提醒数据不写入知识库条目；长期兴趣和计划继续由 topic 系统维护。
