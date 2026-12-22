# context-manager

上下文压缩管理模块。负责根据最近一次模型调用的 `usage.prompt_tokens`，对 `context.json` 中的消息做代码层逻辑删除，并在最高层阈值满足后生成模型 checkpoint 摘要。

## 职责

- 只修改 session 层 `context.json` 中的存储字段。
- 使用 `deleted` / `deletedReason` / `deletedAt` / `compactionLayer` 做逻辑删除。
- 为 main-agent 和 topic-agent 提供不同的压缩策略。
- 压缩触发阈值、代码层冷却、最高层 checkpoint 空闲等待和摘要长度从 `config.agent.contextCompaction` 读取。
- 用内存记录每个 agent、每层代码压缩的冷却时间。
- 最高层 checkpoint 独立于 `1/2/3/4` 代码压缩层，不进入正常消息队列、不写 `archive.json`、不触发 topic-agent 被动分析。
- checkpoint 调用模型时不传 tools，不使用 `tool_choice=auto`；原 main/topic 系统提示词保持不变。
- checkpoint 摘要作为 `role=assistant`、`compactionLayer=checkpoint` 消息插入开始压缩节点之后。
- 持久化 attention 由 session/get 独立保留，不进入 checkpoint 摘要输入，避免摘要重复占用 token。

## 文件

- `index.ts`：统一入口，根据 actor 分发到对应策略。
- `main-agent.ts`：main-agent 专用压缩规则。
- `topic-agent.ts`：topic-agent 专用压缩规则。
- `checkpoint.ts`：最高层模型 checkpoint 调度、模型调用和插入写入。
- `common.ts`：公共类型、逻辑删除工具、工具调用识别和内存冷却状态。
- `input.ts`：登记本目录依赖的外部配置、日志、时间和 session 存储能力。
- `output.ts`：登记本目录允许对外暴露的压缩入口和类型。

## 边界

- 不修改 `archive.json`。
- 不修改 `token-usage.json`。
- 不修改 `transaction-events.json`。
- 不通过平台队列发送消息；checkpoint 只改变 session 层 `context.json`。
