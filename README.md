# QQ 个人 AI 管家 · 记住计划，也看见实际的一天

我们和 [OpenAI 的 dot](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot) 有一个共同目标：让个人 AI 助手记住你在意的事，在两次对话之间继续跟进，需要时主动找你。

**我们更关心计划和真实生活之间的差距。** 你原定三点开会，三点二十才开始。日历该保留哪个时间？两个都保留。下次回顾这一周，你既能看到当时的安排，也能查到实际发生了什么。

Chat Bot is an independent, self-hosted QQ assistant. It shares the goal of OpenAI’s dot — learning what matters to you and following up between conversations. Our focus is daily life: comparing plans with actual activity and deciding when to interrupt.

**[安装与接入](docs/setup.md)** · [项目主页](https://511wuyaoyao.github.io/chat-bot/) · [操作演示](#从一次评审开始) · [使用示例](docs/guide.md) · [架构图](docs/architecture.md) · [Releases](https://github.com/511wuyaoyao/chat-bot/releases) · [文档中心](docs/README.md) · [Agent 文档索引](https://511wuyaoyao.github.io/chat-bot/llms.txt)

![桌面周历，按周查看日程、任务截止时间和睡眠记录，右侧展示近七天统计](docs/media/calendar.png)

*截图和动图均来自 v0.1.0 管理页，使用虚构数据。*

## 我们希望助手读懂你的一天

dot 可以用自己的云端电脑和你连接的应用，持续推进交给它的工作。这个独立项目从你的日常时间线出发，重点解决三个问题。

| 日常问题 | 这个助手如何处理 |
| --- | --- |
| **这周到底做了什么？** | [周历](docs/calendar.md) 区分原计划、实际时间和完成状态。周期任务这次没做，可以如实记下，下一次照常保留。 |
| **哪些事情不用再手动记？** | 按需[接入 Windows 前台活动和小米运动健康](docs/integrations.md)，记录软件使用时段、睡眠和运动。即使 Blender 在前台运行了三小时，也不能据此判定样稿已经交付。 |
| **现在值得打扰我吗？** | 连续修改日历时，系统先合并操作。后台[触发主对话](docs/architecture.md)后，助手可以主动发一条 QQ 消息，也可以保持安静。到点提醒由独立流程扫描。 |

服务由你自己部署，通过 NapCat（OneBot 11）或 QQ 官方机器人接入。计划和记录可以在桌面周历核对，讨论结论可以回到 [Markdown 知识库](docs/data.md)查看原文。业务文件保存在本机，QQ 消息和模型请求仍会经过外部服务。

## 从一次评审开始

> 周四下午三点到四点做方案评审，提前半小时提醒。周三晚上八点前把样稿发出去。

点开周四的「方案评审」，核对 15:00–16:00 的会议时间。取消勾选左侧「日程」，就能单独看清周三 20:00 的「发送样稿」截止线。

![10 秒操作演示，打开方案评审详情，隐藏日程查看任务，再恢复周历](docs/media/review.gif)

动图只演示周历操作。实际接入 QQ 后，模型会根据上下文选择工具，请核对日程和提醒是否都已写入。评审结束后，还可以说「实际三点二十才开始，把讨论结论记到项目笔记」。

## 如何用 QQ 机器人管理日程和笔记？

| 你可以这样问 | 怎样核对结果 |
| --- | --- |
| 每周一早上九点提醒我开周会，这周改到十点 | 查看[周期提醒](docs/calendar.md)，核对本周和下周的时间 |
| 上次评审决定保留哪个镜头？给我笔记原文 | 查看[知识库与长期记忆](docs/data.md)，按路径读回 Markdown 原文 |
| 能把周历放在 Windows 桌面上吗？ | 先启用本地管理页，再配置[桌面常驻显示](docs/integrations.md) |

## 功能与实现

| 入口 | 适合做什么 | 关键实现 |
| --- | --- | --- |
| QQ 私聊与获准的群聊 | 接收消息、识别用户、返回结果 | [适配器](src/adapter/README.md) · [平台](src/platform/README.md) |
| 主对话与后台分析 | 协调工具、执行多步任务、整理话题和记忆 | [Agent](src/agent/README.md) · [提示词](src/prompt/README.md) |
| 知识库 | 整理 Markdown 条目、查原文、按内容检索 | [数据工具](src/tools/data_tools/README.md) |
| 日历与提醒 | 规划时段、追踪截止日期、处理单次和周期事项 | [日程工具](src/tools/schedule_tools/README.md) · [调度](src/scheduler/README.md) |
| 生活时间线 | 对照计划、电脑活动、健康观测和账单 | [扩展接入](docs/integrations.md) |
| 本地管理页 | 查看日历、统计、配置及运行轨迹 | [管理端](src/debug-panel/README.md) |

## 运行概览

准备 Node.js 24、npm、模型凭据以及一个 QQ 接入端。在项目根目录执行 `npm ci`，按[首次启动](docs/setup.md)建立本地配置，再运行 `npm run dev`。启用管理页后打开 [本地工作区](http://127.0.0.1:3457/frontend)。

核心服务使用 TypeScript、Express、WebSocket 和 OpenAI SDK。前端使用 React 和 Vite。OpenSearch、Windows 桌面壁纸、健康同步等需要另行准备，基本对话不依赖这些扩展。

**隐私边界**　业务文件保存在本机。发给模型的上下文、调用外部服务的查询和 QQ 消息会离开本机。首次体验请用测试身份，避免上传个人资料。参见[隐私与维护](docs/operations.md)。

## Releases

**[v0.1.0 · 首个公开预览版](https://github.com/511wuyaoyao/chat-bot/releases/tag/v0.1.0)** 支持 NapCat 和 QQ 官方机器人接入，包含多 Agent 对话、Markdown 知识库、日历与提醒。此版本以源码发布，需要自行配置模型和 QQ 接入端。

[下载 v0.1.0 源码 ZIP](https://github.com/511wuyaoyao/chat-bot/archive/refs/tags/v0.1.0.zip) · [查看全部版本](https://github.com/511wuyaoyao/chat-bot/releases) · [反馈问题](https://github.com/511wuyaoyao/chat-bot/issues)
