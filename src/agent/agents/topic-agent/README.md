# topic-agent

被动分析沿用原始用户消息 ID，队列等待或模型执行期间发生的撤回由通用循环检查。

后台话题提炼 Agent。消费主对话队列中的单轮用户输入与主 Agent 回复，结合 attention 上下文维护 topic 队列，并在证据充分时读写数据条目。

每轮系统消息包含当前用户的长期记忆及 revision；可调用 `update_memory` 修订，工具以 revision 防止旧内容覆盖新内容。长期记忆与 topic、知识库条目分别维护。

`push_topic` 会把 topic 按轮次写回 main 会话上下文：除本轮用户消息与最终回复外，同一轮区间内的工具调用消息与 tool 结果消息也会带上同一个 `topic` 字段（详见 `src/router/session/README.md`）。

写入知识库条目时会自动建立 topic ↔ 条目 的双向关联（多对多）：条目的「话题」字段记归属话题，`topic-queue.json` 的话题条目 `entries` 记它写过的条目；删除条目时同步移除。规则与实现见 `src/agent/attention/topic_entry_link.ts`。
