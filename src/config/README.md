# config

AGENT_REQUEST_RETRIES 控制主 Agent 单次模型请求的重试次数，默认 2。AGENT_RETRY_DELAY_MS 为首次退避毫秒数，默认 500。PLATFORM_REPLY_RETRIES 控制无待发箱的最终回复重试次数，默认 2。

配置模块目录，负责加载 `env/` 下的环境变量文件、解析类型、组织项目运行配置，并执行启动前校验。

## 职责

- `input.ts`：config 目录允许依赖和接收的上游边界。
- `output.ts`：config 目录允许向外暴露的公开边界，业务代码统一从这里读取配置。
- `env.ts`：自动扫描并加载项目根目录下 `env/` 文件夹内的真实 `.env*` 文件。
- `parsers.ts`：提供字符串、数字、布尔值等环境变量解析工具。
- `types.ts`：定义配置相关类型。
- `agent.ts`：组织 Model 通用参数、main/topic/exec 模型重载，以及 Agent 非模型运行配置（含 attention 数据块开关、代码层压缩阈值、最高层 checkpoint 压缩阈值、空闲等待和摘要长度）。
- `services.ts`：组织 DeepSeek、Tavily、Ark 等外部服务配置，一木增量检查间隔由 `accounting.checkIntervalMs` 统一管理。
- `platform.ts`：组织 QQ 平台、NapCat、QQ 官方 Bot 连接配置。
- `identity.ts`：组织单一白名单身份系统：person + accounts，不按平台拆分。
- `runtime.ts`：组织日志和 frontend/debug 面板运行期配置。
- `DEBUG_FRONTEND_HOT_RELOAD`：同地址 Vite 开发模式开关，Config 页可编辑，保存后重启服务生效；生产部署关闭以使用构建资源。
- `validation.ts`：按当前启用的配置执行启动校验。
- `index.ts`：组合并导出最终 `config` 对象。

在 `env/.env.access` 配置 `ACTIVITY_RECORDER_GRACE_SECONDS`（0 到 86400 秒，默认 90），Config 页保存后下一次切出读取新值。

在 `env/.env.access` 配置 `ACTIVITY_RECORDER_MIN_MINUTES`（1 到 1440 整分钟，默认 10），每次结算时读取。

## env 加载规则

- 只扫描项目根目录下的 `env/` 文件夹。
- 自动加载 `env/.env` 和 `env/.env.*`。
- 不加载 `env/.env.example` / `env/.env.*.example`。
- 加载优先级：`env/.env` 先加载，其它 `env/.env.*` 按文件名排序加载，`env/.env.local` 最后加载。
- 后加载的文件会覆盖先加载文件里的同名变量。
- 不再扫描项目根目录下的 `.env*` 文件。
- 不再使用 `CONFIG_ENV_FILES` 这种手动指定加载列表的配置。

## env 文件分工

- `env/.env`：全局基础配置，例如当前 `PLATFORM_ADAPTER`。
- `env/.env.access`：单一白名单与身份系统配置，例如 `QQ_USERS_JSON`、群白名单、管理员。
- `env/.env.agent`：Model 调用参数和 Agent 非模型运行配置。
- `env/.env.debug`：frontend/debug 面板容量和端口等运行期配置。
- `env/.env.llm`：DeepSeek、Tavily、Ark 等外部服务连接配置，只放 API key、base URL、视觉模型等 provider 连接项。
- `env/.env.log`：日志等级、文件日志目录、保留天数等配置。
- `env/.env.platform.napcat`：NapCat / OneBot11 连接配置。
- `env/.env.platform.qqbot`：QQ 官方 Bot 连接配置。
- `env/.env.local`：本机临时覆盖项；不要把长期业务配置放在这里。

## 约定

业务代码只能从 `src/config/output.ts` 读取配置，不直接读取 `process.env`。

本目录是 LLM / Agent / 平台层的调参入口（env + Debug Config 页）。前端用户可见的运行设置（例如日程交付的生成窗口与合并等待时间）不放这里，它保存在数据目录的独立设置文件里，由前端「设置」页读写。

修改或新增配置项时，必须同步维护 `env/` 下对应的真实 env 文件和 example 模板，避免代码里有配置但用户找不到配置入口。

所有配置都需要前端化：修改或新增 `src/config/` 配置时，必须同步维护 `src/debug-panel/backend/config-manager.ts` 和 Config 页 README。敏感项只显示 configured/missing；非敏感项默认做成可视化字段，并按运行期影响接入 platform / heartbeat / access / debug 等 reload hook。

### Model / Agent env 分区

`env/.env.agent` 必须按前端 Config 页的 Model / Agent 分组规则排列：

- `Model - common`：通用模型调用参数，例如 `DEEPSEEK_MODEL`、`AGENT_THINK_MODE`、`AGENT_TEMPERATURE`、`AGENT_MAX_TOKENS`、`AGENT_MAX_ITERATIONS`。
- `Model - main override`：mainAgent 重载参数，只放 `MAIN_*`。
- `Model - topic override`：topicAgent 重载参数，只放 `TOPIC_*`。
- `Model - exec override`：execAgent 重载参数，只放 `EXEC_*`。
- `Agent runtime`：非模型调用参数，例如工具结果截断、topic attention、topic context、事务事件、撤回 TTL、上下文压缩阈值、checkpoint 空闲等待和摘要长度。

所有模型调用相关配置都放在 Model 区，不放进 Agent runtime。`env/.env.llm` 不放聊天模型选择和采样参数，只放外部服务连接信息。

旧兼容别名不再新增；已有明确保留的 legacy 配置只有 `QQ_USER_WHITELIST`，用于 `QQ_USERS_JSON` 为空时生成 legacy person。
