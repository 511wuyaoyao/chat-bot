# 可选集成与桌面

[文档中心](README.md) · [配置入口](../src/config/README.md)

建议先跑通 QQ 对话，再逐项启用扩展。每加入一项都用测试身份验收，避免把第三方认证错误误判成模型故障。

## 检索和外部模型

- **本地资料搜索**　[OpenSearch](../openSearch/README.md) 使用按用户隔离的索引。本机方案使用回环地址 9200 端口。先验证服务可达，再运行 `npx tsx scripts/index-knowledge-opensearch.ts --user demo` 预览，核对目标后才添加 `--apply`。用一条已知笔记分别验证文件和条目检索。
- **联网与视觉**　[服务模板](../env/.env.llm.example) 分开配置 Tavily 和 Ark 的端点与密钥。联网搜索只提交必要关键词。处理图片前确认允许向外部服务发送该内容。

## 形成一条有来源的时间线

| 来源 | 接入和落点 | 解释范围 |
| --- | --- | --- |
| [小米运动健康](../src/tools/health_tools/README.md) | 另装 mihealth-api 到 tools/mihealth-api，准备 Python 虚拟环境，按用户配置 mihealth.json | 睡眠和正式运动可生成 Record。步数和站立是观测证据，缺失时段保持未知 |
| [Windows 前台活动](../src/tools/activity_tools/README.md) | [监视脚本](../tools/activity-recorder/README.md) 输出前台事件，分类器按应用累计有效时长 | 默认宽限 90 秒，达到 10 分钟才写入。切换期间只有前台应用累计时间，锁屏或休眠结算 |
| [一木记账](../src/tools/accounting_tools/README.md) | 按用户同步本地 SQLite，向 Marker 提供交易数据 | 默认每 5 分钟增量检查，每 24 小时全量校对。先核对最后同步结果，再解读统计 |

`get_activity_timeline` 默认查今天，自定义范围最长七天。查看它时区分计划时间、用户校准时间和设备观测。交易查询走 `get_markers`。设备没有上报不代表用户没有活动。

## Windows 常驻显示

1. 先用浏览器打开 [本地管理页](http://127.0.0.1:3457/frontend)。确认页面和 API 均可用。
2. 按 [Lively 修改版说明](../tools/lively-middle-mouse/README.md) 准备依赖和构建产物。WebView2 加载同一网页，中键转发由修改版提供。
3. 在项目根目录执行 `powershell.exe -NoProfile -File .\tools\lively-middle-mouse\Start-Lively.ps1 -Background`。停止时使用同目录的 Stop-Lively.ps1。
4. [桌面通知](../tools/desktop-toast/README.md) 需要单独构建。验证时点「已完成」后回到日历核对对应实例。「关闭」只用于收起通知，不能据此判断事项完成。

[自动启动脚本](../auto-start-dev.bat) 先尝试启动约定目录下的 OpenSearch，再运行开发服务。桌面显示与后端启动是两个独立步骤。不要同时用登录自启动和手动命令启动第二个后端。
