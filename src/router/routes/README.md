# routes

内部 Trigger 附带执行选项，固定路由至个人助理。普通聊天保持命令与模式分流。

普通聊天按用户当前模式分流。内部日历操作消息固定进入个人助理分支，不改变当前模式。

## 子目录

- `assistant/`：个人管家主链路（调用 `mainAgent`、回写 `main/context.json`、入队 `topic-agent`，以及 `assistant` 模式下撤回上下文清理）。
- `codex/`：Codex 专控链路（不读写 `agent/session/`，不入队 `topic-agent`；仅保留外部分流与上下文绑定）。
