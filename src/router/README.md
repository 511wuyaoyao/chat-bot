# router

助理回复只有收到平台消息 ID 后才确认入库。已缓存的主动回复复用原会话，不重新推理。

`trigger/` 维护默认执行选项与按用户合并的触发器。业务接入可用 `MessageQueue.trigger` 传入批次构造函数。普通聊天先按命令与模式分流，内部触发直接进入助理。

引用只可中断同一用户、同一私聊或群内正在处理的原消息及其进度提示。撤回按 personId 与消息 ID 联合定位，处理结束后按 recalledIdTtlSeconds 保留原路由和会话。主动提醒将平台消息 ID 回传调度器，传输重试复用已生成正文。

消息路由层。队列负责运输调度，router 负责命令拦截、模式分流与全局审计。

内部触发与聊天共用串行队列。相同来源键只保留最新待处理版本，执行前调用业务领取和有效性钩子；结果以成功、跳过或失败回传。内部触发固定进入个人助理，来源适配决定是否归档、显示进度或发送回复。

## 文件与目录

- `input.ts`：router 目录允许接收的入参类型边界。
- `output.ts`：router 目录允许输出的结果类型边界。
- `message-queue.ts`：消息队列，负责串行处理、引用中断、撤回和入队归档。
- `message-router.ts`：消息网关，负责命令拦截、按模式分流到 `routes/*` 以及统一出站审计归档。
- `mode-state.ts`：维护每个用户当前的对话路由模式（`assistant` / `codex`）及外部模式配置。
- `commands/`：命令层，直接执行 `/` 开头的命令，不经过 AI。
- `routes/`：命令拦截之后、按模式进行业务分流的路由分支（`assistant/` 个人管家链路、`codex/` Codex 专控链路）。
- `archive/`：archive 持久化，供 Router 层记录全模式审计日志。

## 权限边界

Router 层可以读写 `router/archive/`，不直接持有自研 Agent 的 `session/` 存储（已迁至 `src/agent/session/`）。
`routes/codex/` 禁止读写 `agent/session/` 与入队 `topic-agent`。
