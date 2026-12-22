# tools

日程工具注册入口同时提供单次交付的查询和修改，Main 与 Exec 共用同一业务服务。

全局工具执行目录。工具从 `src/prompt/tools/` 引用模型可见的完整定义及使用指南，在此注册到 `toolRegistry` 并执行；Agent 按需选配。

## 工具分类

| 目录 | 工具 | Agent 选配 |
|---|---|---|
| `data_tools/` | add_entry, update_entry, delete_entry, get_entry（搜索条目/文件及精确读取）, get_tree, create_folder, delete_folder, delete_file, update_folder | topic-agent 全部, main/exec 只读 |
| `schedule_tools/` | Event、Task、Marker、Record 的增删改查，Reminder 的创建、查询、修改，以及实例工具 `get_deliveries`、`update_delivery` | main-agent, exec-agent |
| `topic_tools/` | push_topic, ask_user, get_topic_context | topic-agent 写入, main-agent 查询 |
| `web/` | deepseek_web_search, tavily_search | main-agent 使用 deepseek_web_search，exec-agent 使用 tavily_search |
| `accounting_tools/` | 一木同步和 SQLite 账本，向 Marker 提供交易数据。新增账单可唤醒主 Agent | main-agent、exec-agent 通过 `get_markers` 查询 |
| `health_tools/` | 小米每 5 分钟检查增量，新增睡眠和运动 Record 可唤醒主 Agent，`get_activity_timeline` 只读本地时间线 | main-agent、exec-agent |
| `memory_tools/` | update_memory；`memory_data_engine/` 按用户保存 `memory/memory.md` | topic-agent |
| `activity_tools/` | 消费 Windows 前台快照，把稳定的电脑活动会话写入 LifeRecord；不判断实时当前状态 | 后台启动 |

## 设计原则

- **注册制**：独立工具可自行注册；同一领域的一组工具可通过专用注册入口集中注册
- **Agent 选单**：各 Agent 从全局目录按名选取
- **执行分离**：agent 特有的工具（delegate 等）在 agent 自己的 tools.ts 中选配与执行，不走 toolRegistry；模型可见定义同样归 `src/prompt/tools/`
