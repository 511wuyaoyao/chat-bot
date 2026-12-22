# prompt

主 Agent 使用纯文本标题。开场原文之后依次为核心原则、时间基准、能力范围、消息类型与回复权限、可用工具说明、回复风格。用户记忆在请求时追加。

主 Agent 区分未来约定与本次操作。单次查询缺少字段时，根据当前工具能力寻找明细来源。Topic Agent 按用户原话保留约定范围和条件，避免把助手对工具能力的判断写进用户记忆。

自主静默必须显式调用 stay_silent，空白正文不代表成功静默。强制静默由执行层保证。

main-agent.ts 维护统一的主提示词和 stay_silent 定义。普通聊天无前缀，Trigger 用户消息以 [TRIGGER:OPTIONAL_REPLY] 或 [TRIGGER:SILENT] 开头。额外权限和审阅说明不写入历史。

已确认的设备记录作为物理事实。主 Agent 按原计划日期定位 Delivery，唯一匹配且满足条件时直接完成，以设备时段推断实际位置。用户明确今天完成但未给时刻时用消息时间推断。日历强制静默事件只作为后续对话的背景。

模型输入目录，集中维护 main / topic / exec 的系统提示词、完整工具定义、工具使用说明、动态 attention 包装文案和统一回复风格。公开入口只导出发给模型的内容；用户可见文案归 `src/messages.ts`。

- `main-agent.ts` 维护主对话 Agent 的核心原则和行动边界。每轮先从各业务模块的职责出发，分别判断同一条消息的意义和处理需求，再综合决定如何回应、是否调用工具。`trigger/` 保存日历静默审阅与到点主动对话提示词，后者只给类型标签、标题、人类可读时间和补充说明。
- `topic-agent.ts`：后台话题提炼、知识库读写、长期记忆修订和主动 `/topic` 对话规范；被动分析每轮先独立检查长期记忆差异，再判断 topic 与 entry。
- `checkpoint-compaction.ts`：最高层模型上下文 checkpoint 压缩提示词，区分 main/topic，并包含闲聊处理规则与摘要长度约束。
- `exec-agent.ts`：执行 Agent 的任务处理规范。
- `attention.ts`：动态上下文注入的包装文案。
- `memory.ts`：将当前用户长期记忆与可选修订版本组成系统消息。
- `tools/`：按 data、schedule（event/task/marker 含交易查询/reminder/record）、topic、web、health、memory、delegate 维护工具定义与使用指南；系统提示词将话题与知识库合并为对话沉淀工具包，将日程、账本和健康时间线合并为物理事实工具包。每个工具包依次介绍基础数据结构及关系、各类工具、详细规则；物理事实工具包使用工具树。Main / Exec 原先位于工具包之后的领域规则按角色迁入对应工具包，原文保存在 `tools/main-package-rules.ts` 和 `tools/exec-package-rules.ts`。参数 schema 由 API 的 `tools` 字段传输。
- 工具进度文案由 `src/messages.ts` 的 `TOOL_PROGRESS_MESSAGES` 管理。主 Agent 不向平台自动发送进度。
- `style.ts`：统一回复风格。
- `input.ts`：登记本目录依赖的外部边界。
- `output.ts`：登记本目录允许向外暴露的公开边界。
