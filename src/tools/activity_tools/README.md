# activity_tools

诊断日志在 `data/<用户ID>/activity/logs/events-<UTC小时序号>.jsonl`。每行记录写入时间和事件，覆盖监听器启停、全部前台事件（含忽略和未知进程）、分类、会话开始、宽限、恢复、锁屏、休眠、时长不足、写入完成或失败。时间为 UTC，时长单位为毫秒。仅保留进程名和 PID 等诊断字段，不保存窗口标题、路径或按键。按写入时间滚动清理 24 小时以前的行，停机期间到期的内容下次启动清理，不影响正式 Record。

前台切换按事件计时。切到任何其他应用时，原应用独立等待 ACTIVITY_RECORDER_GRACE_SECONDS（默认 90 秒）。提前返回可接续，仅当前前台应用累计时长。到期按首次切出时刻结束，锁屏或休眠结算全部会话。有效前台时间达到 ACTIVITY_RECORDER_MIN_MINUTES（默认 10 分钟）才写入。cod.exe 与 cod25-cod.exe 共享游戏身份，CODM.exe 独立。

电脑活动记录模块的 TypeScript 运行边界。它消费根目录 `tools/activity-recorder/windows-foreground-monitor.ps1` 输出的 Windows 前台快照，把稳定的已分类软件会话写入现有 LifeRecord。模块不提供实时当前活动判断。当前分类器使用本地可解释规则，AI 首次分类接口预留到后续版本。

普通媒体播放不默认记录。Grimorio 是视频设计参考库，在本项目中按 `creative_work` 记录为「Grimorio 参考库」。

