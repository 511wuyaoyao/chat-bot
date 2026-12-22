# Chat Bot · QQ 个人 AI 管家

在 QQ 里交代一件事，在日历上看它如何推进，在知识库里找回当时的决定。

这个项目把 QQ 对话、个人资料、日程和生活记录放在同一套服务中。Node.js 进程连接消息平台和模型，按用户保存数据。React 管理页提供周历、统计、设置与调试视图，也可以通过 Windows 桌面组件常驻显示。

[安装与接入](docs/setup.md) · [使用示例](docs/guide.md) · [架构图](docs/architecture.md) · [文档中心](docs/README.md)

## 从一次评审开始

> 周四下午三点到四点做方案评审，提前半小时提醒。周三晚上八点前把样稿发出去。

这句话里有一个占用时间的会议、一个有截止时间的任务，以及一个提醒。可以在日历里分别核对它们。评审结束后，还可以继续说「实际三点二十才开始，把讨论结论记到项目笔记」。前者用于校准实际时间，后者作为可检索的资料保留。模型选择的工具取决于上下文，关键安排请核对写入结果。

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
