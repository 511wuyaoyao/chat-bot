# task

任务写入成功后通知调度器重算截止时间，并通知已打开的日历刷新。

任务领域目录，管理需要用户完成并可确认结果的 Task，例如交作业、买票、缴费和家务。

## 领域语义

Task 回答“什么事情需要完成”。Task 与 Event 使用同一套 `TimeRule` 和 RFC 5545 重复规则，但 Task 实例是没有持续时间的待办时间点。

## 数据结构

基础数据结构见 [`types.ts`](./types.ts)。

## 职责

- 创建、更新、完成、取消和查询 Task。
- 管理时间规则、紧急程度、完成状态和条目级主动对话开关。
- 承载 `proactiveChat`：开启后每个任务实例（DDL）到点时，由调度层伪造一条内部私聊让助理主动开口，说话方向由 `description` 引导；该字段只在 `true` 时落盘，不改变 Reminder / Delivery 与状态机。
- 使用与 Event 相同的标准日历规则生成一次性或重复任务实例。
- 持有属于当前 Task 的具体 Reminder。
- 接收用户“完成、稍后、取消”等回应并转换为任务状态变化。

## 非职责

- 不表示固定时间段的占用；课程、会议等属于 `event/`。
- 不直接决定某一次消息是否已经发送。
- 不直接写入 Delivery 历史。
- 不直接操作 `data/<personId>/schedule/task/tasks.json`，持久化必须经过统一存储边界。

## 与其他模块的关系

```text
Task
├── 创建时生成对应 Reminder
├── Reminder 为每个 occurrence 按 DDL 释放终极 Delivery
├── Reminder 可释放其他普通 Delivery
└── 用户确认完成后结束仍待处理的 Delivery
```

Task 的发生规则决定哪些时间点产生任务实例；Reminder 读取这些实例，并按 DDL 释放终极 Delivery 或其他普通 Delivery。

## 当前阶段

`create_task`、`get_tasks`、`update_task`、`delete_task` 四个工具已实现并注册到 Main Agent 与 Exec Agent，Task JSON 原子写入完整。
`get_tasks` 默认仅返回 `pending`；可用 `status` 选 `completed`、`cancelled` 或 `all`，并用成对的 `fromDate` / `toDate` 按实际实例开始日期闭区间筛选，返回完整 Task 对象。
状态通过 `update_task` 的 `status` 字段在 pending / completed / cancelled 之间迁移，不存在独立的完成或取消工具。
桌面端确认终极 Delivery 后，`complete-task.ts` 检查非周期 Task 的全部离散实例；只有每个实例的终极 Delivery 均为「已完成」时，才把 Task 改为 `completed`。周期 Task 不因单次确认结束整个系列。
撤销实例的完成确认时，非周期且已结束的 Task 恢复为 `pending`；周期 Task 的业务状态仍不受单次实例切换影响。

交付联动（best-effort，失败不影响主操作）：

- 有效 Task 创建与修改后同步窗口内的终极提醒；规则变更会取消窗口内已失效的未提交交付。
- 标记 `completed` 时完成全部已生成的终极提醒并停止后续生成；标记 `cancelled` 时取消未结束交付。扫描器补偿写路径失败的状态联动。
- 删除成功后取消该 Task 全部未结束的终极提醒。
- `task-store.ts` 物理删除 Task 后会清理对应 Reminder；清理失败会记录日志，不回滚已经删除的 Task。
- 到点主动对话由交付扫描独立领取：`proactiveChat` 的 Task 实例到截止时间时返回「待发言事项」；截止时间过去后仍未完成，交付转为「已提交」。入队发送由 `src/scheduler/` 完成。

新 Task 的终极交付由调度器扫描。定时任务可触发桌面通知，开启 `proactiveChat` 后还可触发主动对话。`schedule_engine/` 只兼容旧提醒。
