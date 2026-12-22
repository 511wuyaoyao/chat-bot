# agents

三个 Agent 的职责目录：`main-agent/` 处理用户对话与简单工具调用，`exec-agent/` 执行多步骤任务，`topic-agent/` 在后台整理话题与知识条目。各目录自行声明可用工具和提示词入口，通用循环位于上级 `agent/`。
