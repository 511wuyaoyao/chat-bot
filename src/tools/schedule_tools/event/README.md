# event

日程文件写入成功后通知调度器重算开始和结束时间，并通知已打开的日历刷新。

日程事件领域目录，管理由一个或多个简单时间规则组成的 Event，例如课程、会议、预约、项目排期和活动。

## 领域语义

Event 回答“同一事项按哪些时间规则发生”。每条规则独立展开为具体实例；复杂日程由多条简单规则组合，展开后的每个实例是前端日历中的一个色块。所有实例共享 Event 的标题、紧急程度和提醒策略，颜色由前端根据紧急程度统一映射。Event 可以被明确标记为已完成，但不能仅因时间结束而自动完成。

重复 Event 的单条 `timeRule` 必须是固定时间间隔的单一序列，每个周期只产生一个实例。当前接受 `MINUTELY`、`HOURLY`、`DAILY`、`WEEKLY`，可设置正整数 `INTERVAL`、`COUNT` 和 `UNTIL`；每周 `BYDAY` 最多一个星期几。多个星期几拆成多条规则。月度、年度及其他会改变实例间距的 `BY*` 条件不属于这一约束。重复规则不能使用 `excludeDates`；需要跳过某次时拆成前后规则。该约束在创建和替换 `timeRules` 时由存储层校验。

## 数据结构

基础数据结构见 [`types.ts`](./types.ts)。

## 当前文件

- [`create-event.ts`](./create-event.ts)：`create_event` Agent 工具定义；创建 Event 后调用未注册的内部 Reminder 工具。
- [`get-events.ts`](./get-events.ts)：`get_events` Agent 工具定义；默认读取 `confirmed`，支持按状态和实际实例日期区间筛选。
- [`update-event.ts`](./update-event.ts)：`update_event` Agent 工具定义；按 ID 局部修改，`timeRules` 使用完整替换语义。
- [`delete-event.ts`](./delete-event.ts)：`delete_event` Agent 工具定义；只负责不可逆的物理删除。
- `event-store.ts` 物理删除 Event 后会清理其对应 Reminder；清理失败会记录日志，不回滚已经删除的 Event。
- [`event-store.ts`](./event-store.ts)：增删改校验、ID 与时间戳生成、`events.json` 读取和原子写入。
- [`complete-event.ts`](./complete-event.ts)：非周期 Event 的全部终极交付完成后同步业务状态，撤销单次完成时重新打开宿主。
- [`types.ts`](./types.ts)：Event 的直接持久化结构。

## 职责

- 创建、更新、取消和查询 Event。
- 承载 `proactiveChat`：开启后每个实例到点时，由调度层伪造一条内部私聊让助理主动开口，说话方向由 `description` 引导；该字段只在 `true` 时落盘，不改变 Reminder / Delivery 与状态机。
- 校验规则列表非空、计算边界、实例持续时间、RRULE 和排除日期。
- 将每条简单规则展开成指定日期范围内的具体实例。
- 根据 `timeRules` 和排除日期动态计算 Event 的整体起止时间，计算结果不写入 `events.json`。
- 持有属于当前 Event 的具体 Reminder。
- 为规则展开后的每个实例生成对应的 Delivery 时间信息。
- 为前端提供可逐项渲染和执行冲突检测的明确时间分布。

## 非职责

- Event 的“已完成”只表示该日程在业务上已明确结束；需要追踪交付结果、截止时间或待办流程的事项仍属于 `task/`。
- 不直接发送消息或启动定时器。
- 不直接写入 Delivery 历史。
- 除 `event-store.ts` 外，其他 Event 代码不得直接操作 `data/<personId>/schedule/event/events.json`。

## 与其他模块的关系

```text
Event
├── timeRules[] → 展开为具体实例 → 前端色块与冲突检测
├── 创建时生成对应 Reminder
├── Reminder 为每个具体实例释放终极 Delivery
├── Reminder 可释放其他普通 Delivery
└── 不依赖 Task 的完成状态
```

一个现实事项可以同时拥有 Event 和 Task。例如“参加志愿活动”是 Event，“活动前提交报名材料”是 Task；二者可以关联，但不应合并状态。

## 当前阶段

当前已实现 Event 的创建、条件读取、修改和删除能力，四个工具由上级 `register-event-tools.ts` 统一注册，并同时提供给 Main Agent 与 Exec Agent。`get_events` 不传参数时返回全部 `confirmed` Event；`status` 可显式选 `completed`、`cancelled` 或 `all`。`fromDate` / `toDate` 成对提供，按实例开始日期闭区间筛选，返回仍是完整 Event 对象。创建 Event 时会幂等创建对应默认 Reminder；Reminder 创建失败时补偿删除刚创建的 Event。

交付联动（best-effort，失败由扫描器补偿）：有效 Event 创建与修改后同步窗口内的终极提醒；标记 `completed` 时完成全部已生成终极提醒并停止后续生成；标记 `cancelled` 或删除时取消未结束交付。规则变更会取消窗口内失效的未提交交付。`proactiveChat` 的 Event 实例在开始时由交付扫描独立领取主动对话；实例持续时间结束后仍未完成，交付才转为「已提交」。入队发送由 `src/scheduler/` 完成。旧提醒运行层暂由 `schedule_engine/` 保留，但不再向 Agent 暴露旧工具。

前端确认非周期 Event 的终极提醒后，仅在该 Event 的全部离散实例均已完成时将宿主设为 `completed`；撤销某次确认时恢复为 `confirmed`。周期 Event 保持系列状态不变。交付扫描会补齐历史上终极交付已全部完成、宿主仍为 `confirmed` 的非周期 Event。
