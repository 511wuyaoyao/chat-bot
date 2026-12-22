# reminder

`get_top_reminders` 为已经生成的有效交付返回 `deliveryId`，跳过及已完成的实例不参加排名。实例修改交给上级目录的 Delivery 服务。

提醒定义领域目录。通用 `Reminder` 类组合语义模型；旧 `default` 记录仍作为终极 Delivery 的关联。

## 领域语义

Reminder 是连接宿主与 Delivery 的发牌器，回答“这个事项需要在什么时间释放哪些提醒”。每个 Event 或 Task 创建时都创建对应 Reminder；Reminder 再为宿主的具体 occurrence 释放一条或多条 Delivery。

Task DDL 和 Event occurrence 对应的终极 Delivery 也由 Reminder 释放。Marker 不创建 Reminder，也不生成 Delivery。

## 当前数据结构

[`types.ts`](./types.ts) 定义 `ReminderBase<TReminderType>`、旧 `DefaultReminder`、新 `ConfiguredReminder` 及两种模型的配置联合类型。通用字段包括：

- `id`：当前用户范围内稳定唯一的 Reminder ID。
- `ownerType`：宿主是 `task` 还是 `event`。
- `ownerId`：宿主 Task 或 Event 的稳定 ID。
- `reminderType`：由具体子类型固定的判别字段。
- `createdAt` / `updatedAt`：持久化时间戳。

`ConfiguredReminder` 额外保存 `focus`、`enabled`、`revision`、完整 `models` 列表和可选的 `rankingState`。后者记录最近一次进入 Top-N 结果的实例、时间与次数，只用于下一轮排序，不表示已投递。`reminder.ts` 的 `Reminder` 运行时类校验并组合模型，`toJSON()` 转成可持久化对象。`DefaultReminder` 保留旧数据结构；首次配置时原位升级并保留 ID，使已生成的终极 Delivery 继续引用同一 Reminder。数据保存于：

```text
data/<personId>/schedule/reminder/reminders.json
```

`createReminderTool` 仍是 Event/Task 自动创建默认关联的内部工具。独立注册给 Main/Exec Agent 的工具是 `create_reminder`、`get_reminders`、`update_reminder`、`get_top_reminders`；创建只接受已有宿主，修改时 `models` 整体替换。Top-N 工具输入 `n`（1–5），展开宿主未来一年的时间规则，排除已完成与逾期实例，每份 Reminder 只评估最近一个有效实例；不依赖终极 Delivery 已提前生成。进入结果后，同一次调用会写入 `rankingState`；后续评分用 6 小时指数衰减的重复曝光惩罚，强制边界只在该实例首次进入结果时保持强制排序。进展模型暂无进展事实源，暂以 Reminder 创建时间作为周期锚点；进入结果不视为取得进展。工具不发送消息、不改 Delivery 状态。没有独立删除工具，Event/Task 物理删除后由其存储层级联清理对应 Reminder。

`get_reminders` 只向 Agent 返回已配置的语义 Reminder，内部 `DefaultReminder` 不暴露。优先按 `reminderId` 或 `ownerId` 定点查询；未知 ID 时可用宿主的精确 `ownerTitle`，同名可附 `ownerType` 缩小范围，所有同名匹配都会返回。不传筛选条件返回全量已配置记录；全量工具结果可能被 Agent 上下文的长度上限截断，不可用来证明列表完整。

## 当前边界

- 暂不定义提醒强度、重试、预设、覆盖和静音结构。
- 不记录某个 Delivery 的状态；执行事实属于 `delivery/`。
- 不直接发送消息、轮询时间或修改宿主状态。
- 所有 Delivery，包括终极 Delivery，都必须携带释放它的 `reminderId`。
- Event/Task 只向内部工具传入 `ownerType` 和 `ownerId`，不读取 Reminder 内部结构。

当前已实现默认 Reminder 的创建、语义 Reminder 的配置增查改、Top-N 排序与查询曝光状态、按宿主级联删除及 JSON 原子写入。终极 Delivery 的生成由 `../delivery/sync-ultimate-deliveries.ts` 幂等获取 `reminderId` 后完成；Top-N 查询不会自动发送，线上提醒行为仍由 `schedule_engine/` 的旧结构承担。

`filter/` 提供语义 Reminder 评分前的纯资格过滤：禁用、宿主已完成或取消、实例已逾期的输入均被排除。内部终极 Delivery 不作为语义 Reminder 的评分候选。

## 语义模型目录

两种可组合的语义模型各自位于本目录直属子文件夹。一个事项可以启用多个模型，但每个模型只负责自己的提醒目的，不重复产生同一种判断。`progress_checkin/` 与 `deadline_delivery/` 已有独立类、固定曲线和纯评分入口；外层 `Reminder` 已组合两个模型。根目录 `score-reminder.ts` 从 Reminder 配置与实例/进展锚点调用两条既有曲线，直接相加有效的有限分数。`get-top-reminders.ts` 负责候选实例、排序和查询曝光状态；自动发送流程尚未接入。

| 子目录 | 唯一负责的问题 |
|---|---|
| `progress_checkin/` | 用户负责的事项有没有推进？目前提供进展跟进时间需求曲线 |
| `deadline_delivery/` | 最终成果能否在截止前交付？目前提供 DDL 前的时间需求曲线 |

事前准备若有明确完成时刻，可作为 Task DDL 交给 `deadline_delivery`。单次准时参与目前不设独立模型；Event 开始时刻如何接入通用定时评分仍待设计。跨多次实例的执行频率、外部回复与流程结果都可作为 `progress_checkin` 读取的进展事实，不另设模型。

离线 demo 先调用 `filterReminders`，再对每份有效配置调用 `scoreReminder`。规范跟进日由进展锚点和 `targetIntervalDays` 算出，截止曲线读取 Task 实例 DDL；模型自己的 `urgencyMultiplier` 已包含在返回分中，合成时不重复相乘。任一模型达到强制边界时返回 `forced=true`、`score=null`，不把 `Infinity` 当作普通分数。固定场景演示可运行 `npx tsx scripts/reminder-scoring-demo.ts`。

## 待实现的打分参数

以下是未来完整决策层的参数记录。当前 `scoreReminder` 只把两个语义模型的时间分相加；Top-N 查询在其外层暂用固定的查询曝光惩罚。真实提醒反馈、多样性和宿主紧急度均未参与这版得分。自动发送尚未接入。逾期事项由 `filter/` 排除，不处理逾期分数。

- **紧急度**：依据 Task / Event 的紧急程度打分；需要定义默认紧急度及各紧急度对应的设置参数。
- **临近时间曲线**：计划时间越近，候选的时间分越高；需要确定提前多久开始加分，以及分数随剩余时间变化的方式。只计算计划时间之前的候选，不包含逾期曲线。
- **打扰度**：当前只依据最近一次进入 Top-N 查询结果的时间和次数使用固定惩罚；实际发送时间、用户反馈与可调权重待接入。
- **反馈**：依据用户对提醒的回应调整后续打分；具体反馈类型及影响方式待设计。
- **多样性**：避免短时间内连续选择内容或事项过于相近的提醒；具体判定与权重待设计。

临近时间曲线的具体窗口和函数、语义相关参数尚未确定；逾期时间曲线不纳入 Reminder 设计。
