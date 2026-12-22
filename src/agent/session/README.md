# session

`run.ts` 提供单轮会话视图。读写独立控制，关闭读取时只追加本轮消息，关闭写入时注意力只在本轮更新。长期记忆与业务工具副作用独立于会话历史。

会话上下文持久化目录。

## 存储结构

```text
data/{personId}/session/
  {personId}_{random}/
    main/
      context.json
    topic/
      context.json
    exec/
      context.json
```

`personId` 是系统内部长期身份 ID，不是平台账号 ID。平台账号 ID / openid 应保留在消息入参字段里，不能作为 data 根目录语义使用。

topic queue 是 person 级全局文件，不隶属单个 session：

```text
data/{personId}/topic-queue.json
```

## 文件

- `get.ts`：上下文窗口构建，负责 system prompt、历史消息和 attention 注入；存在最高层 checkpoint 时，只从最近 checkpoint 消息开始返回历史。
- 长期记忆由 agent-loop 在每轮模型请求前从用户文档读取并追加到首条 system 提示词，不写入 `context.json`。
- `set.ts`：上下文消息写入与元数据更新，含按轮次写入 topic 标注。
- attention 作为带 `attention=true` 标记的 system 消息持久化。`agent-loop` 在本轮用户消息写入前按 `AGENT_ATTENTION_REINJECT_IDLE_SECONDS` 比较上次模型回复时间；缓存窗口内沿用旧版，超过窗口先把旧版本正文清空为 `null` 并逻辑删除，再在历史末尾、本轮用户消息前追加新版。`get.ts` 按历史顺序构建模型请求，不把 attention 固定挪到基础 system 后面；若 checkpoint 截断了有效 attention，则在摘要后补入当前版本。逻辑删除保留标记、时间戳和删除元数据供审计，不再把旧正文发给模型。
- `utils/types.ts`：`StoredMessage` 类型。
- `utils/storage.ts`：路径工具，支持 agent 子目录注入。

## topic 元数据

`StoredMessage.topic` 由后台 topic-agent 在 `push_topic` 时按轮次写入：范围是「本轮用户消息 → 本轮最终 assistant 回复」，区间内的 assistant 工具调用消息和 `role=tool` 结果消息一并带上同一个 topic；区间不越过下一条用户消息。该字段只存储、不回传给模型；main 上下文压缩层 2 用它决定普通对话消息是否保留（无 topic 会被标记 `main_no_topic` 删除）。

## checkpoint 窗口规则

最高层模型上下文压缩会写入一条 `role=assistant`、`compactionLayer=checkpoint` 的摘要消息。`get.ts` 构建模型上下文时会先过滤 `deleted=true`，再从最近一条 checkpoint 开始返回到最新消息。checkpoint 之前的消息仍可留在 `context.json` 中用于审计，但不再进入后续模型上下文。
