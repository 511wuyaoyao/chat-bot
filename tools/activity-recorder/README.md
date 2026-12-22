# activity-recorder

Node 端将每次前台通知及会话处理结果写到 `data/<用户ID>/activity/logs/`，按条滚动保留 24 小时。

电脑活动记录器把稳定的前台软件会话转换为 LifeRecord。它不判断用户当前状态，也不保存原始键盘内容。常驻软件先被内置规则忽略，新软件可以由调用方注入分类结果，分类结果应持久化在上层应用配置中。

`windows-foreground-monitor.ps1` 加载 `Foreground.cs`，启动读取一次前台，随后通过 Windows 消息循环监听前台切换、锁屏与休眠。支持 `-Once` 单次诊断。保留 UTF-8 BOM 以兼容 Windows PowerShell 5.1。锁屏和休眠立即结算，不采集输入时长。普通切出宽限期由 Bot 的 `ACTIVITY_RECORDER_GRACE_SECONDS` 控制，默认 90 秒。

当前应用分类使用本地规则，包含 Steam、Epic Games、Riot Games、Battle.net 路径和常见游戏名。Steam、Epic、Riot、Battle.net 启动器属于忽略进程。AI 首次分类接口暂未接入，后续可在 `classifyProcess` 外层增加缓存分类器。

