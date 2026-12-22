# deadline_delivery

截止交付模型。只关注最终成果能否在 Task 的 DDL 前交付；事前准备若有明确完成时刻，也可表示为 Task DDL。不承担日常进展询问，逾期事项不参与本模型。

## 配置字段

| 字段 | 含义 |
|---|---|
| `attentionWindowDays` | DDL 前多久开始进入候选，必须大于 0 |
| `urgencyMultiplier` | 正数，乘在本模型的时间需求分上 |

`deadline-delivery.ts` 定义 `DeadlineDeliveryModel`、参数校验与纯函数式 `evaluate(nowMs, deadlineAtMs)`。DDL 来自 Task 的具体 occurrence，不复制到模型配置。全天 DDL 对应的实际截止时刻由调用方确定。

## 曲线

令 `x = (now - (deadlineAt - attentionWindow)) / attentionWindow`。`x=0` 时得分为 0；`0<x<1` 时按 `urgencyMultiplier × 10 × x^1.5 / (1−x)` 单调递增；`x=1` 是强制边界，返回 `forced=true`、`score=null`，不把 `Infinity` 写进普通分数。窗口前和 DDL 后均不进入候选。

类本身只计算时间需求，不读取 Task 状态，也不负责候选过滤、领取或发送。扫描可能跳过精确的 DDL 时刻，截止前兑现强制提醒的策略需要统一决策层实现。
