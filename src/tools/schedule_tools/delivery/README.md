# delivery

主动待发项记录推理是否已开始、已生成的正文和原会话 ID，以区分尚未执行的事件、结果不明的中断和待重发的正文。

周期实例的 `未完成` 表示用户明确确认本次没做，是归档终态并参与去重。它可从待处理或已完成实例写入，也可更正为已完成；不改变后续周期规则。`incompleteAt` 保存确认时间，日历操作日志记录 `mark_incomplete` 供主动对话理解。

chat-outbox.json 独立持久化待发主动对话和重试正文，按实例去重，不影响交付完成状态。日历日志保留原始字节，读取时隔离损坏行至 changes-偏移量.bad，追加时先与未换行的末条分隔。消费游标与批次尝试记录以临时文件原子替换。

交付写入后发布数据变更通知，调度层据此重算最近边界，前端据此刷新。`calendar-notifications.ts` 在操作日志写入成功、批次领取或释放、合并等待时长保存变更后通知同进程订阅者。前端写入携带毫秒时间，其他来源不延长静默期。日志与消费游标用于重启恢复。

`scheduledAt` 是当前计划时间，决定实例键和归档月份。推迟会取消旧交付并生成新交付。周期或多次规则拆出的独立实例用 `movedFrom` 区分同一时刻的不同来源，单次 DDL 的改期前值可查操作日志。校准实际时间保留计划时间和实例键，Task 的截止时间不随完成时间移动。`completedAt` 表示确认完成时间，`actualAt` 表示本次定时日程或任务的实际显示位置，`timeAccuracy` 用 `exact` 和 `inferred` 区分明确与推断。撤销清除实际时间。`changes.jsonl` 记录毫秒时间，`changes.attempt` 防止超时或重启重复请求，失败批次留给私聊或新操作。

`已跳过` 是独立终态，归档并参与去重，不计为完成。日历操作写入本用户目录下的 `changes.jsonl`，`changes.cursor` 记录主 Agent 已消费的字节位置。服务只返回合并后的前端操作，不触发对话。

提醒工作项领域目录，管理 Reminder 为 Event 或 Task 的具体 occurrence 释放的提醒工作项。

## 领域语义

Delivery 回答“一条提醒工作项是否已经提交，以及是否已经结束”。它不记录消息发送中、网络失败或平台送达等传输状态。

前端勾选定时 Event 或 Task 时，完成状态和按操作时间推断的实际时间一起写入，跨日仍归原计划实例。明确时间不能被推断值覆盖。用户勾选完成时，不自动创建或绑定 Record。Record 与 Marker 同属标记，独立于交付生命周期。

Delivery 有两种用途：

- `终极提醒`：Reminder 根据 Task DDL 或 Event occurrence 释放的最后一条必要提醒。
- `普通提醒`：Reminder 在终极提醒之前或之后释放的其他提醒。

所有 Delivery 都必须保存释放它的 `reminderId`。Marker 不创建 Reminder，因此也不生成 Delivery。

## 状态流

```text
未提交 → 已提交 → 已完成
   └──────────→ 已取消
       已提交 → 已取消
已完成 → 撤销确认 → 原先的未提交或已提交
未提交或已提交 → 已跳过（仅本次）
未提交、已提交或已完成 → 未完成（用户确认本次没做）
未完成 → 已完成（纠正本次结果）
宿主明确完成 → 待处理和已取消的终极提醒转为已完成，已跳过保持不变
```

- `未提交`：已经生成并排期，实例尚未结束。到点主动对话由独立的 `proactiveClaimedAt` 领取痕迹控制。
- `已提交`：实例结束后仍等待用户处理对应事项。前端「待确认逾期项」的准入状态就是它：只有 `已提交` 的交付才有资格进入该列表。
- `已完成`：对应事项已经解决，本 Delivery 不再产生后续工作。
- `已取消`：宿主取消、规则变化或用户取消使其失效。

状态迁移由 `delivery-store.ts` 的 `updateDeliveryStatus`、`setUltimateDeliveryCompletion`、`completeUltimateDeliveriesForOwner` 与 `reconcileOverdueDeliveries` 统一处理，任何其他代码不得直接改写 `status`。当前迁移来源：

- 调度层扫描器在写入或时间边界到达时展开宿主实例，并调用 `reconcileOverdueDeliveries`：Task 在截止时间之后、Event 在持续时间结束之后转为「已提交」；全天事项在日期过去后才逾期。先前过早提交的实例可恢复为「未提交」。
- 计划时刻到来时，扫描器调用 `claimDueProactiveDeliveries` 领取开启主动对话的交付，先写 `proactiveClaimedAt` 再入队，避免每轮重复开口；该领取不改变交付状态。
- 逾期列表通过 `changeDeliveryCompletion` 确认完成，只作用于「已提交」的终极提醒。
- 日历条目弹窗的完成图标调用 `setUltimateDeliveryCompletion`：`未提交` 或 `已提交` 可以直接标记为 `已完成`；撤销时从归档恢复到原先的提交状态，清除 `completedAt`，并保持同一个 Delivery ID。
- 前端确认终极交付后，由 Event / Task 领域检查非周期宿主的全部实例是否均已完成，再决定是否结束整个宿主；撤销时重新打开该宿主。周期宿主的单次完成不结束系列。
- Agent 将 Event / Task 标记为 `completed` 时，批量完成该宿主待处理和已取消的终极提醒，保留已跳过记录；扫描器也会补偿这一步。宿主完成后不再生成新交付。
- 宿主删除或规则变更时由写入路径调用 `cancelDeliveries`。

时间经过不会让 Delivery 自动变成「已完成」；「已完成」只能由明确的用户操作写入。

「已提交」只负责进入前端「待确认逾期项」；到点主动对话独立领取，并要求实例落在新鲜度窗口内（`src/scheduler/README.md`）。

消息投递尝试、重试和错误属于后续执行记录，不扩展 `ReminderDeliveryStatus`。本目录的扫描入口只推进状态并**返回**到点待发言事项，不负责发送；入队由 `src/scheduler/` 完成，旧 `system_proactive` 条目已停用。

## 数据边界

- 每条 Delivery 必须绑定 `reminderId`、`ownerType`、`ownerId` 和 `occurrenceId`。
- 一次性与周期性宿主都使用 occurrence，避免周期状态误写到整个系列。
- 同一个 Reminder 为同一 occurrence 最多释放一个终极 Delivery。
- 确定性 ID 规则：`id = "dlv_" + occurrenceId.replace(/[: ]/g, "_")`。
  `occurrenceId` 由共享解析器生成，通常为 `${ownerType}:${ownerId}:${scheduledAt}`，独立改期实例另带原时间后缀。改期时归档旧交付并生成未提交的新交付，重置主动提醒领取状态。
  例如 `dlv_task_tsk_1a2b_2026-10-15_09_00`。同一 occurrence 反复同步永远得到同一个 id，这是幂等生成的前提。
  未来引入「普通提醒」时必须扩展 ID 方案（追加类型段），不得与原规则冲突。
- 具体数据结构见 [`types.ts`](./types.ts)。

## JSON 存储边界

```text
data/<personId>/schedule/delivery/
├── pending.json
└── history/YYYY-MM.json
```

- `pending.json` 保存状态为“未提交”或“已提交”的 Delivery。
- “已完成”“未完成”“已取消”和“已跳过”的记录按月归档。
- **归档月份恒等于 `scheduledAt.slice(0, 7)`**，不是完成时间或取消时间的月份。
  范围查询按 `scheduledAt` 逐月定位 history 文件，只有这个不变量才能保证“上个月到期、本月才完成”的记录在查询上个月时被读到。
- **排序不变量**：`deliveries` 数组恒定按 `(scheduledAt, id)` 字典序升序，写入时二分插入。
  范围查询按 `scheduledAt.slice(0, 10)` 对 pending 与相关 history 文件做二分切片；读取时若发现文件被外部改乱，
  只在内存中重排并记录告警，不回写。
- 幂等生成的去重范围必须同时覆盖 pending 与该 occurrence 所属月份的 history，
  否则已归档的「已完成」「未完成」或「已跳过」记录会被下一次同步重新生成。
  但「已取消」记录不参与去重：它表示该 occurrence 的提醒曾经失效，
  宿主重新启用或规则恢复后应当可以重新生成。
- 归档顺序固定为「先写 history，再写 pending」；两步之间崩溃会留下同 id 双份，
  读取侧按 id 去重并以已归档记录为准，因此不会丢状态。
- 同一用户的读取、状态迁移和归档都经由本目录的同步 fs 原子写（临时文件 + rename）完成；
  Node 单线程 + 同步 IO 已经天然串行，因此当前不额外引入写入队列。
- 生成入口与扫描入口分别在 `sync-ultimate-deliveries.ts` 与 `../scan-deliveries.ts`。

## 运行设置

`delivery-settings.ts` 维护全局一份 `data/delivery-settings.json`：

```text
data/delivery-settings.json
└── { schemaVersion, deliveryWindowDays, scanIntervalSeconds }
```

- `deliveryWindowDays`：交付生成的滑动窗口半径（天），1-365，默认 30。
- `scanIntervalSeconds`：仅兼容旧设置文件与接口，当前调度不读取此值。
- `calendarDebounceMinutes` 为前端操作合并等待分钟数，范围 1 至 1440，默认 5。按最后一次有效前端写入重新计时。
- 由前端「设置」页通过 `/frontend/schedule/settings` 读写；不放进 `src/config`（那是 LLM / Agent 层的调参入口），也不随 person 拆分。
- 读取方（生成函数、扫描器）在**调用/每轮**读取，保存后无需重启即可生效；文件缺失、损坏或越界时回退默认值并收敛区间，保证运行永远拿到可用值。

## 当前阶段

存储、状态机、范围查询、幂等生成与定时扫描已实现；写入路径（创建/修改/删除 Event 与 Task）在成功后触发同步或取消。
逾期确认走 `/frontend/deliveries/complete`，详情切换完成走 `/frontend/deliveries/completion`，推迟和结束系列走 `/frontend/deliveries/action`。
到点主动对话已接入：`scan-deliveries.ts` 产出 `proactiveFires`，但只返回数据不发送。
本目录只维护状态与归档并返回候选事项。桌面通知和按条目开启的主动对话由 `src/scheduler/` 调度。
