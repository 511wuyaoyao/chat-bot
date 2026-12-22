# Windows 系统通知发送器

桌面横幅使用 WinUI 3 窗口，右下角显示蓝底白字的「已完成」和灰色「关闭」，不抢焦点。多条提醒按顺序展示，每条停留 10 秒，悬停时暂停。超时后保留通知中心记录，点击任一按钮移除对应记录。

自绘横幅展示时，原生通知通过 `SuppressDisplay` 仅写入通知中心，保留系统默认按钮和随程序构建的两个 PNG 图标。免打扰、通知权限关闭、无法读取通知模式或横幅初始化失败时交由系统决定展示方式。

`Toast.csproj` 使用 Windows App SDK 构建独立原生程序。后台扫描器从 `bin/Release/net9.0-windows10.0.22621.0/win-x64/Toast.exe` 启动常驻进程，通过标准输入发送 JSON 通知命令，标准输出接收 `shown` 与按钮动作回执。通知提供「✓ 已完成」和「× 关闭」两个按钮；关闭不写交付状态。先构建此项目再启动 chat-bot。编译采用独立的自包含 .NET 9 与 Windows App SDK，不需要网页权限或 Lively 前台窗口。

本机可复用 `tools/lively-middle-mouse/.nuget` 中的依赖，按项目根目录执行：

```powershell
$env:NUGET_PACKAGES = (Resolve-Path 'tools/lively-middle-mouse/.nuget').Path
$env:DOTNET_CLI_HOME = (Resolve-Path 'tools/lively-middle-mouse/.dotnet-home').Path
& 'tools/lively-middle-mouse/.sdk/dotnet.exe' build 'tools/desktop-toast/Toast.csproj' -c Release -p:NuGetAudit=false
```

通知受 Windows 通知设置和免打扰状态控制。此发送器已在本机普通用户会话下调用成功；文件系统沙箱内会因 Windows App SDK 拒绝访问而失败，不能用沙箱结果判断真实桌面通知是否可用。
