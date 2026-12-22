# agent

主 Agent 在当前轮重试暂时失败的模型请求，沿用已有工具结果。强制静默直接返回 context_only，不进入模型循环。

主 Agent 的普通聊天直接返回最终正文。后台触发传入 AgentRunOptions，支持主动选择 stay_silent 或配置 forceSilent 强制静默。来源配置留在 Router。

主对话与后台话题提炼按用户和原始消息 ID 检查撤回，避免其他用户同号消息干扰。

聊天与日历消息共用 Router 的消息队列。日历操作结果以 `user` 身份写入主会话。前端配置全部业务工具。独立触发时仅写上下文，提前合并到私聊时由私聊使用工具。

主 Agent 的工具定义保持一致。Trigger 前缀随用户消息存入历史，临时说明仅拼入当前请求的用户消息。执行工具前校验运行时白名单。

若真实私聊先到，主 Agent 把待送达的日历消息排在本次用户文本之前，共用同一轮推理。仅在正常结束且返回正文后确认私聊携带的批次。

多 Agent 架构。通用循环引擎 + 三个独立 Agent，各选各的工具。

## 架构

```
session/               ← 自研 Agent 会话上下文存储与压缩（仅服务 assistant/topic/exec）
agent-loop.ts          ← 通用循环引擎（tools/prompt/model/params 可配置）
tool-registry.ts       ← 全局工具目录（tools/ 下所有工具注册于此）
llm-client.ts          ← 共享 OpenAI 客户端（懒加载单例）
qa-fallback.ts         ← 兜底 QA（API 失败时使用）

agents/
  main-agent/          ← 主 Agent（对话 + 路由）
    index.ts           ←   入口 + 会话管理
    tools.ts           ←   工具选单
  exec-agent/          ← 执行 Agent（plan 执行）
    index.ts
    tools.ts
  topic-agent/         ← 话题 Agent（静默提炼）
    index.ts

attention/             ← 注意力层（目录树、时间、话题等 → 本轮上下文注入）
  index.ts             ←   组装入口
  folder_tree.ts       ←   目录树上下文（30s 缓存）
  time.ts              ←   当前时间
  topic_queue.ts       ←   话题队列 CRUD（内存缓存 + 原子写入）
```

稳定 attention 持久化在各 Agent 的 `context.json`。缓存窗口内沿用当前版本，超过后在本轮用户消息前替换。群聊身份信息和主对话缓存中已过时的当前时间在请求尾部单独注入。

长期记忆在每次模型请求前从 `data/{personId}/memory/memory.md` 重读，并附加到首条 system 提示词。它不持久化到会话历史，也不受 attention 刷新间隔影响；topic-agent 额外看到 revision 以提交更新。

## 工具分配

| Agent | 工具 |
|---|---|
| main-agent | deepseek_web_search, get_entry, get_tree, get_topic_context, Event 增查改删, delegate |
| exec-agent | tavily_search, get_entry, get_tree, Event 增查改删 |
| topic-agent | data 全套（读写）, push_topic, ask_user, update_memory |

主 Agent 与执行 Agent 通过 `get_markers` 查询普通标记、交易明细及收支汇总。

`get_activity_timeline` 只读日程与本地设备观测。小米增量检查更新 Record，新增睡眠与运动可触发主 Agent 自主回复。缺少数据不能据此推断静止。

主 Agent 与执行 Agent 也可调用 Record 增删改查工具，主动保存对话中有充分依据的已发生行为，并区分行为来源、时间精度、证据和确认状态。

## 调用链

```
router → mainAgent → agentLoop(tools: 主 Agent 选单, prompt: PROMPT_MAIN)
  mainAgent → delegate → execAgent → agentLoop(tools: exec 选单, session: exec/context.json)
  topic-agent 通过独立队列消费（不在此层触发）
```

## 权限边界

```
agent-loop ← 唯一拥有 session 读写权限（agent/session/ set/get）
main/topic/exec-agent ← 不碰 session，只传 sessionId 给 agentLoop

Router 层（message-queue, message-router）
  → 只读写 router/archive/（archive.json）
  → routes/codex 禁止读写 agent/session/
```
