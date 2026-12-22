# topic_tools

话题工具目录。提供 topic 队列写入、用户确认询问，以及按 topic 查询历史上下文的工具。

## 职责

- `push-topic.ts`：标注当前对话 topic；新 topic 会写入用户级 topic 队列，已有 topic 只标注当前对话。
- `ask-user.ts`：由 topic-agent 上下文覆盖执行，用于询问用户是否确认追踪。
- `get-topic-context.ts`：完整名称精确读取 topic 描述和 main 会话历史；未精确命中时从全部话题（含 `persist=no`）返回最多 5 个候选，由调用方选定完整名称后再次查询。
- 精确命中的话题附带 `dialogueCount`；旧话题未回填的历史轮次不在此计数内。
- `input.ts`：本目录允许依赖和接收的外部边界。
- `output.ts`：本目录允许向外暴露的公开边界。
