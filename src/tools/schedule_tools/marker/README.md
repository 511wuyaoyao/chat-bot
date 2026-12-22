# marker

一木新账单复用主动标记调度和待发箱。以标记 ID 去重，避免有效期内调整账单时间重复触发。仅将金额、时间、说明和记账地点交给账单提示词，来源 ID 不作为对话指引。

主动标记先将本次选中的实例交给调度器持久化，再登记同窗口的全部候选。触发台账只负责领取去重，平台发送重试由调度器负责。

日期标记领域目录，管理只需要标在日期上的客观事实，例如图书发售、游戏上线、影视上映、成绩公布、生日与纪念日。

## 领域语义

Marker 回答“某个日期发生了什么”。它不占用一段时间，也不需要用户完成，因此既不是 `event/` 也不是 `task/`。

同一件现实事项可以同时产生多个对象：图书发售是 Marker，新书分享会是 Event，下单购买是 Task。三者互相独立，不共享完成状态。

Marker 没有持久化状态。某个标记是否已经过去，由当前时间与 `timeRules` 即时计算，不写入 `markers.json`。

## 数据结构

基础数据结构见 [`types.ts`](./types.ts)。

三种类型的差异只有一个轴：

```text
Event  = 基础元数据 + TimeRule（含 durationMinutes） + status
Task   = 基础元数据 + TimeRule                     + status
Marker = 基础元数据 + TimeRule
```

## 当前文件

- [`types.ts`](./types.ts)：Marker 的直接持久化结构。
- [`marker-store.ts`](./marker-store.ts)：创建与更新校验、ID 与时间戳生成、`markers.json` 读取和原子写入。
- [`create-marker.ts`](./create-marker.ts) / [`get-markers.ts`](./get-markers.ts) / [`update-marker.ts`](./update-marker.ts) / [`delete-marker.ts`](./delete-marker.ts)：四个 Agent 工具定义，由 `../register-marker-tools.ts` 统一注册。`get_markers` 无参数时继续查即将发生的实例。查询交易、指定时间段或文本筛选时默认涵盖过去和未来。
- [`marker-fire-store.ts`](./marker-fire-store.ts)：主动对话触发台账 `marker-fires.json`（与 `markers.json` 同目录，保留今天+昨天），记录已领取的实例。
- [`proactive-fire.ts`](./proactive-fire.ts)：收集开启 `proactiveChat` 的 marker 到点待发言事项；先把窗口内候选全部登记，再只为最新一条产出（防同窗多条规则补发）。

## 职责

- 创建、更新、取消和查询 Marker。
- 复用与 Event、Task 相同的 `TimeRule`，记录日期事实的发生时间。
- 通过 RFC 5545 重复规则表达生日、纪念日等每年重复的标记。
- 为前端提供可渲染为日期标签、图标或时间轴节点的时间点。

## 非职责

- 不占用一段时间；课程、会议等固定时段属于 `event/`。
- 不需要用户完成或确认；需要行动并确认结果的事项属于 `task/`。
- 标记不占用计划时段，不阻止同时安排日程。周历仍对标记的圆点和文字做视觉避让。
- 不直接发送消息或启动定时器。
- 不直接写入 Delivery 历史。

## 与其他模块的关系

```text
Marker
└── timeRules[] → 展开为具体日期点 → 前端标签与时间轴节点
```

Marker 不拥有 Reminder，也不生成终极或额外 Delivery。

## 当前阶段

创建、读取、修改、删除四个 Agent 工具已实现并注册到 Main Agent 与 Exec Agent，JSON 持久化与原子写入完整。
查询的 `status=upcoming|past|all` 是按具体实例相对当前时间计算的查询条件，不会写入 Marker。日期区间由成对的 `fromDate` / `toDate` 指定，按发生日期闭区间筛选；同一个重复 Marker 可以同时有过去和未来实例。

## 统一查询

`get-markers.ts` 按账单来源 ID 将标记与插件提供的 SQLite 交易字段关联，查询时区分 normal 和 transaction。创建、修改、删除工具只接受普通标记，账本同步仍可通过内部存储入口维护交易标记。交易明细不返回原始账单或来源 ID。

交易筛选支持分类、方向、金额绝对值、备注和地点。关键词跨字段匹配，不同筛选条件取交集。交易汇总按分类、日、月或地点分组，金额按分累计，负数冲减原方向，排除不计入总额的交易。明细按时间或金额排序，普通标记按筛选范围内的首次匹配时间排序，每个标记只出现一次。分页受条数和工具结果字符上限共同约束，总额按完整筛选结果计算。
修改只支持局部字段更新与规则整体替换；Marker 没有 status，因此不存在完成与取消。

Marker 不创建 Reminder、不生成 Delivery，宿主操作也不触发交付同步。

存储写入后通知调度器重排，主动标记展开时提供当天后续时间点。唯一的例外是主动对话：开启 `proactiveChat` 的 marker 到点时会由 `src/scheduler/` 伪造一条内部私聊让助理开口（方向由 `description` 引导），触发记录写进 `marker-fires.json`。发言不产生 Reminder 或 Delivery，也不进「待确认逾期项」。带时刻的实例按新鲜度窗口判断（30 分钟），date-only 实例当天任意一轮都可发言。
