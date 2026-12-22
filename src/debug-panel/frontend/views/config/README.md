# views/config

Config 页面负责配置的可视化读取、编辑、保存和热更新。

Debug Limits 分组包含 `DEBUG_FRONTEND_HOT_RELOAD`，控制浏览器和桌面壁纸共用的 Vite 开发模式；保存后重启服务生效。

## 职责

- 加载和轮询 `GET /frontend/config`。
- 保存 `PATCH /frontend/config`。
- 管理当前页面 toolbar。
- 管理配置 draft、dirty 字段、字段错误、保存状态和保存消息。
- 管理配置分组选择。
- Model 与 Agent 的可折叠子栏目进入页面时默认全部收起；用户手动展开的状态在本次页面挂载期间保留，不写入后端配置。
- 自动刷新时保留用户未保存的 editable draft。
- 以可视化 person/account 编辑器管理 `QQ_USERS_JSON`。
- 平台配置必须拆分展示：
  - `Platform`：当前 adapter、端口、WebSocket ping、业务消息心跳等通用运行项。
  - `NapCat`：`NAPCAT_BASE_URL`、NapCat 原始事件日志、`NAPCAT_TOKEN` 配置状态。
  - `QQBot Official`：QQ 官方 Bot transport、AppID、OpenAPI base URL、API timeout、webhook path、原始事件日志、AppSecret 配置状态。

## 只读规则

- 只有 token、secret、API key 这类敏感凭据状态应该作为只读字段展示。
- token、secret、API key 只显示 configured/missing，不显示明文，也不从前端编辑。
- 非敏感配置如果可以运行期生效，就应该做成可编辑热更新字段。
- 非敏感但不适合作为表单字段的信息，放进 `readOnlyStatus` JSON 状态区展示，不放成 readonly 表单项。

## 平台配置分组规则

- 不同平台的配置必须分开写、分开展示，不允许全部塞进 `Platform` 组。
- `Platform` 组只放跨平台通用项：
  - `PLATFORM_ADAPTER`
  - `PORT`
  - `WS_PING_INTERVAL_SECONDS`
  - `WS_PING_SUMMARY_MINUTES`
  - `HEARTBEAT_MINUTES`
  - `HEARTBEAT_FAIL_THRESHOLD`
- `NapCat` 组只放 NapCat / OneBot11 专属项：
  - `NAPCAT_BASE_URL`
  - `NAPCAT_RAW_EVENT_LOG_ENABLED`
  - `NAPCAT_TOKEN` 配置状态
- `QQBot Official` 组只放 QQ 官方 Bot 专属项：
  - `QQBOT_TRANSPORT`
  - `QQBOT_APP_ID`
  - `QQBOT_API_BASE_URL`
  - `QQBOT_API_TIMEOUT_MS`
  - `QQBOT_WEBHOOK_PATH`
  - `QQBOT_RAW_EVENT_LOG_ENABLED`
  - `QQBOT_APP_SECRET` 配置状态

## 配置前端化规则

- `env/` 和 `src/config/` 中新增或修改的配置，默认都必须进入 Config 页。
- 敏感配置进入 Config 页时只展示 configured/missing 状态，不提供输入框。
- 非敏感配置必须提供可视化字段，能热更新的要接入对应 reload hook。
- Config 页顶层分组必须按配置职责划分，不允许因为历史命名把模型参数混进 `Agent`。
- 所有模型调用相关配置必须统一放进 `Model` 顶层分组，包括模型名称、temperature、max tokens、max iterations、thinking 模式，以及后续新增的其它模型采样、输出或推理预算参数。
- `Agent` 顶层分组只放非模型调用参数，例如工具结果截断、topic attention、topic context、事务事件、撤回 TTL 等运行期编排配置。
- `Agent` 顶层分组必须拆成可折叠子栏：
  - `注意力`：目录树、时间、话题队列和群聊上下文的注入开关，以及重新注入间隔。
  - `工具结果`：工具结果截断等工具注入限制。
  - `Topic attention`：topic attention 注入窗口。
  - `Topic context`：topic 历史上下文读取窗口。
  - `事务与撤回`：事务事件保留数量和撤回 ID 防抖。
  - `上下文压缩`：main/topic 各层代码压缩触发阈值、最高层 checkpoint 阈值、空闲等待、摘要长度和代码层冷却时间。
- `Model` 顶层分组必须拆成四个可折叠子栏：
  - `通用 model`：`AGENT_THINK_MODE`、`AGENT_TEMPERATURE`、`AGENT_MAX_TOKENS`、`AGENT_MAX_ITERATIONS`，以及作为默认模型来源的通用模型配置。
  - `main 重载`：`MAIN_MODEL`、`MAIN_TEMPERATURE`、`MAIN_MAX_TOKENS`、`MAIN_MAX_ITERATIONS`。
  - `topic 重载`：`TOPIC_MODEL`、`TOPIC_TEMPERATURE`、`TOPIC_MAX_TOKENS`、`TOPIC_MAX_ITERATIONS`。
  - `exec 重载`：`EXEC_MODEL`、`EXEC_TEMPERATURE`、`EXEC_MAX_TOKENS`、`EXEC_MAX_ITERATIONS`。
- `Model` 内每个子栏必须有边框或等价容器清晰包围，并支持展开/收起；折叠状态属于前端本地 UI 状态，不写入 env。
- `Model` 子栏里的字段顺序统一为：模型名称、thinking/推理模式、temperature、max tokens、max iterations；某个子栏没有的字段可以跳过，但不能打乱现有字段顺序。
- `main/topic/exec` 重载字段为空时表示继承通用配置，页面文案必须明确表达“为空则继承通用 model”。
- 每个配置项后面必须有中文备注，说明用途、单位、保存后的影响或敏感字段展示规则。
- 中文备注必须写给最终使用者看，不允许只写英文说明或只写变量名含义。
- 如果某个配置不能前端化，必须在本 README 写明原因和替代查看方式。

## 配置中文备注清单

| 配置项 | 中文备注 |
|---|---|
| `PLATFORM_ADAPTER` | 当前启用的平台适配器。保存后会重建对应平台连接。 |
| `PORT` | 本地 adapter HTTP 端口。保存后会重建当前平台 adapter。 |
| `WS_PING_INTERVAL_SECONDS` | WebSocket ping 间隔，单位秒。保存后会重建当前平台 adapter。 |
| `WS_PING_SUMMARY_MINUTES` | WebSocket 心跳统计日志折叠汇总间隔，单位分钟。保存后会重建当前平台 adapter。 |
| `HEARTBEAT_MINUTES` | 业务消息心跳间隔，单位分钟；0 表示禁用。保存后会重启消息心跳。 |
| `HEARTBEAT_FAIL_THRESHOLD` | 业务消息心跳连续失败告警阈值。保存后会重启消息心跳。 |
| `NAPCAT_BASE_URL` | NapCat / OneBot11 HTTP 地址。保存后会重建当前平台 adapter。 |
| `NAPCAT_RAW_EVENT_LOG_ENABLED` | 是否打印 NapCat 原始事件。保存后会重建当前平台 adapter。 |
| `QQBOT_TRANSPORT` | QQ 官方 Bot 连接方式：websocket 主动连接网关，webhook 等待公网 HTTPS 回调。 |
| `QQBOT_APP_ID` | QQ 官方机器人 AppID。非密钥，保存后会重建 QQBot adapter。 |
| `QQBOT_API_BASE_URL` | QQ 官方 OpenAPI 基础地址。保存后会重建 QQBot client。 |
| `QQBOT_API_TIMEOUT_MS` | QQBot API 请求超时时间，单位毫秒。保存后会热重载 QQBot client。 |
| `QQBOT_WEBHOOK_PATH` | QQBot webhook 本地路径，仅 webhook transport 使用。保存后会重建 QQBot adapter。 |
| `QQBOT_RAW_EVENT_LOG_ENABLED` | 是否打印 QQBot Gateway/Webhook 原始事件。保存后会重建 QQBot adapter。 |
| `QQ_USERS_JSON` | 跨平台共享的用户身份配置；一个 person 可以绑定多个平台账号。 |
| `QQ_GROUP_WHITELIST` | 允许机器人响应的群号列表，支持逗号或换行分隔。 |
| `QQ_ADMIN_IDS` | 管理员账号 ID 列表，支持逗号或换行分隔。 |
| `ACTIVITY_RECORDER_MIN_MINUTES` | 单次电脑活动最短前台分钟数，默认 10，结算时生效。 |
| `ACTIVITY_RECORDER_GRACE_SECONDS` | 电脑活动切出宽限秒数，默认 90，0 立即结束。保存后下次切出生效。 |
| `QQ_ADMIN_NAME` | 管理员展示名称，用于提示词和管理相关文案。 |
| `AGENT_THINK_MODE` | 控制 OpenAI 兼容聊天调用的思考模式参数。 |
| `AGENT_MAX_ITERATIONS` | 单次 Agent 循环最多可执行的迭代轮数。 |
| `AGENT_TEMPERATURE` | Agent 默认采样温度；越高回复越发散，越低越稳定。 |
| `AGENT_MAX_TOKENS` | Agent 默认回复最大 token 数。 |
| `AGENT_TOOL_RESULT_MAX_CHARS` | 工具结果注入模型前保留的最大字符数。 |
| `AGENT_ATTENTION_TREE_ENABLED` | 是否向 attention 注入知识库目录树。关闭后模型看不到长期记忆的目录结构，需要靠 get_tree / get_entry 主动查询。 |
| `AGENT_ATTENTION_TIME_ENABLED` | 是否向 attention 注入当前时间。关闭后模型会失去时间感，明天、这周五这类相对日期会算错，日程与提醒场景请保持开启。 |
| `AGENT_ATTENTION_TOPICS_ENABLED` | 是否向 attention 注入话题队列。关闭后模型不会主动看到正在追踪的话题，仍可通过 get_topic_context 主动查询。 |
| `AGENT_ATTENTION_GROUP_CHAT_ENABLED` | 是否向 attention 注入群聊上下文（群号、发言人、管理员判定）。仅对群聊消息生效。 |
| `AGENT_ATTENTION_REINJECT_IDLE_SECONDS` | 提示词缓存窗口，单位秒：距该会话上次模型回复超过该值时替换旧 attention；窗口内沿用旧版本。默认 540 秒，0 表示每轮替换。 |
| `AGENT_TOPIC_ATTENTION_FULL_COUNT` | 完整注入到 attention 的最新活跃 topic 数量。 |
| `AGENT_TOPIC_ATTENTION_TITLE_COUNT` | 完整窗口之前，仅注入 topic 标题的活跃 topic 数量。 |
| `AGENT_TRANSACTION_EVENT_MAX_KEEP` | 事务事件缓存最多保留的事件数量。 |
| `AGENT_RECALLED_ID_TTL_SECONDS` | 撤回消息 ID 的短期防抖保留时间，单位秒；0 表示只处理当前队列/当前消息。 |
| `AGENT_MAIN_COMPACTION_LAYER1_THRESHOLD` | main-agent 第 1 层上下文压缩触发阈值，单位 prompt tokens。 |
| `AGENT_MAIN_COMPACTION_LAYER2_THRESHOLD` | main-agent 第 2 层上下文压缩触发阈值，单位 prompt tokens。 |
| `AGENT_MAIN_COMPACTION_LAYER3_THRESHOLD` | main-agent 第 3 层上下文压缩触发阈值，单位 prompt tokens；当前策略预留。 |
| `AGENT_MAIN_COMPACTION_CHECKPOINT_THRESHOLD` | main-agent 最高层模型 checkpoint 压缩触发阈值，单位 prompt tokens。 |
| `AGENT_MAIN_COMPACTION_CHECKPOINT_IDLE_SECONDS` | main-agent 达到最高层阈值后等待用户不继续对话的时间阈值，单位秒。 |
| `AGENT_MAIN_COMPACTION_CHECKPOINT_MAX_CHARS` | main-agent 最高层 checkpoint 摘要最大中文字符数。 |
| `AGENT_MAIN_COMPACTION_COOLDOWN_SECONDS` | main-agent 代码层上下文压缩冷却时间，单位秒。 |
| `AGENT_TOPIC_COMPACTION_LAYER1_THRESHOLD` | topic-agent 第 1 层上下文压缩触发阈值，单位 prompt tokens。 |
| `AGENT_TOPIC_COMPACTION_LAYER2_THRESHOLD` | topic-agent 第 2 层上下文压缩触发阈值，单位 prompt tokens。 |
| `AGENT_TOPIC_COMPACTION_LAYER3_THRESHOLD` | topic-agent 第 3 层上下文压缩触发阈值，单位 prompt tokens。 |
| `AGENT_TOPIC_COMPACTION_LAYER4_THRESHOLD` | topic-agent 第 4 层上下文压缩触发阈值，单位 prompt tokens；当前策略预留。 |
| `AGENT_TOPIC_COMPACTION_CHECKPOINT_THRESHOLD` | topic-agent 最高层模型 checkpoint 压缩触发阈值，单位 prompt tokens。 |
| `AGENT_TOPIC_COMPACTION_CHECKPOINT_IDLE_SECONDS` | topic-agent 达到最高层阈值后等待用户不继续对话的时间阈值，单位秒。 |
| `AGENT_TOPIC_COMPACTION_CHECKPOINT_MAX_CHARS` | topic-agent 最高层 checkpoint 摘要最大中文字符数。 |
| `AGENT_TOPIC_COMPACTION_COOLDOWN_SECONDS` | topic-agent 代码层上下文压缩冷却时间，单位秒。 |
| `MAIN_MODEL` | mainAgent 使用的模型名称。 |
| `MAIN_TEMPERATURE` | mainAgent 的采样温度。 |
| `MAIN_MAX_TOKENS` | mainAgent 单次回复最大 token 数。 |
| `MAIN_MAX_ITERATIONS` | mainAgent 单次循环最多迭代轮数。 |
| `TOPIC_MODEL` | topicAgent 使用的模型名称。 |
| `TOPIC_TEMPERATURE` | topicAgent 的采样温度。 |
| `TOPIC_MAX_TOKENS` | topicAgent 单次回复最大 token 数。 |
| `TOPIC_MAX_ITERATIONS` | topicAgent 单次循环最多迭代轮数。 |
| `EXEC_MODEL` | execAgent 使用的模型名称。 |
| `EXEC_TEMPERATURE` | execAgent 的采样温度。 |
| `EXEC_MAX_TOKENS` | execAgent 单次回复最大 token 数。 |
| `EXEC_MAX_ITERATIONS` | execAgent 单次循环最多迭代轮数。 |
| `DEBUG_TRACE_MAX_KEEP` | Debug trace 最多保留的条数，保存后会立即裁剪超限缓存。 |
| `LOG_LEVEL` | 终端日志显示等级；文件日志仍通过统一 logger 写入。 |
| `DEBUG_TRACE_MAX_BYTES` | Debug trace 持久化文件最大字节数；0 表示不按字节限制。 |
| `DEBUG_DETAIL_CACHE_MAX_BYTES` | 详情缓存最大字节数；0 表示不按字节限制。 |
| `DEEPSEEK_API_KEY` | DeepSeek API Key 配置状态；只显示 configured/missing，不展示明文。 |
| `TAVILY_API_KEY` | Tavily API Key 配置状态；只显示 configured/missing，不展示明文。 |
| `ARK_API_KEY` | Ark API Key 配置状态；只显示 configured/missing，不展示明文。 |
| `NAPCAT_TOKEN` | NapCat token 配置状态；只显示 configured/missing，不展示明文。 |
| `QQBOT_APP_SECRET` | QQBot AppSecret 配置状态；只显示 configured/missing，不展示明文。 |

## 私有状态

- config state。
- config draft。
- dirty keys。
- field errors。
- selected config group。
- saving 状态。
- save message。
- 页面加载错误。

## 边界

- 保存、撤销、dirty 判断、字段错误展示都属于本页面，不上移到 `App.tsx`。
- 不展示或编辑敏感密钥明文。
- 不直接写 env 文件；只能通过 `PATCH /frontend/config`。
- 不把 `QQ_USERS_JSON` 退回大段 JSON textarea，除非后续明确决定取消可视化编辑器。
