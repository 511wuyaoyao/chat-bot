# codex

Codex 专控模式路由分支。

- 负责把用户消息转交给外部 Codex 运行时桥接层（后续接入 `codex app-server`），并保留当前用户的 `cwd` / `threadId` 路由上下文。
- **严禁读写 `agent/session/`**，也不向 `topic-agent` 投递对话。
- 审计归档由上级 `message-router.ts` 与 `message-queue.ts` 统一处理。
