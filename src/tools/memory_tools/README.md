# memory_tools

长期记忆工具目录。`memory_data_engine/` 负责按用户读写 `data/{userId}/memory/memory.md`，文档固定包含 `# 用户偏好` 和 `# 长期事实` 两个分区。

`register-memory-tools.ts` 注册 `update_memory`，仅由 topic-agent 选用。当前文档由 Agent 循环直接注入系统消息；更新时提交两个完整分区和系统消息中的版本，过期版本拒绝写入。`input.ts` 和 `output.ts` 声明目录边界。

工具描述要求长期事实每条只保留一句简短的核心信息，尽量少用逗号；助手提出但用户未采纳的方案不写成用户事实。
