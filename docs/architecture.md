# 架构与消息生命周期

[文档中心](README.md) · [入口组装](../src/index.ts) · [路由](../src/router/README.md)

服务在同一 Node.js 进程内组装平台、心跳、消息队列、调度器、同步模块与本地管理页。Main、Exec、Topic 是不同的执行角色，共用模型调用和工具基础设施。外部平台、模型端点和可选检索服务各自有独立的失败条件。

```mermaid
flowchart LR
  QQ[QQ] <--> A[适配器]
  A <--> P[平台层]
  P --> Q[消息队列]
  S[调度与业务触发] --> Q
  Q --> M[Main]
  C[会话与注意力] --> M
  M --> E[Exec]
  M --> T[工具注册表]
  E --> T
  M --> R[回复投递]
  R --> P
  R -->|收到平台消息 ID| H[会话与归档]
  H --> B[Topic]
  B --> K[话题与长期记忆]
  K --> C
  T --> D[按用户存储]
  UI[React 管理页] <-->|HTTP 与 SSE| API[管理后端]
  API <--> D
```

## 一次私聊经过哪些阶段

1. [适配器](../src/adapter/README.md) 屏蔽 NapCat 和官方 Bot 的协议差异。[平台层](../src/platform/README.md) 将外部事件转换为内部消息并提供发送能力。
2. 路由处理身份、消息分流和入队。业务触发可以通过 [Trigger](../src/router/trigger/README.md) 指定本轮的历史读写、工具范围与静默行为。
3. [注意力层](../src/agent/attention/README.md) 按开关组装知识目录树、时间、话题与群聊上下文。会话历史和长期记忆有各自的读写边界。
4. [Main](../src/agent/agents/main-agent/README.md) 负责当前轮决策，可直接调用工具或交给 [Exec](../src/agent/agents/exec-agent/README.md) 分步完成。Exec 返回执行摘要，最终用户回复由主链路处理。
5. 平台返回消息 ID 后确认最终正文、记录会话和归档，并进入后续话题处理。[Topic](../src/agent/agents/topic-agent/README.md) 结合上下文整理话题、资料与长期记忆。

## 返回值如何解释

| AgentResult | 队列侧含义 |
| --- | --- |
| `reply` | 有正文待投递，成功后调用一次性确认 |
| `silent` | 本轮决定保持静默，工具可能已经执行 |
| `context_only` | 仅处理上下文，强制静默路径跳过模型 |
| `cancelled` | 本轮已取消，检查撤回与中断信号 |
| `failed` | 本轮执行失败，需结合轨迹定位阶段 |

## 三处重试各自解决什么问题

模型请求暂时失败时，主循环保留已取得的工具结果并重试当前请求。普通最终回复发送失败时，平台层重发已有正文。主动对话另有持久待发箱，按实例恢复发送。对有副作用的工具，先读回结果再决定是否重做。关闭会话写入也不会回滚已经执行的领域写入。

界面通过 HTTP 读取快照，通过 SSE 获得需要更新的范围。前端显示刷新、消息送达和后台话题提炼可能在不同时间完成。
