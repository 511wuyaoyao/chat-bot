# 启动项目专用的 Lively 中键版本，使用独立数据目录并加载本地前端壁纸。
param(
    [string]$Url = 'http://127.0.0.1:3457/frontend',
    [switch]$Background
)

$ErrorActionPreference = 'Stop'
$livelyRoot = $PSScriptRoot
$livelyBuild = Join-Path $livelyRoot 'build'
$livelyExe = Join-Path $livelyBuild 'Lively.exe'
$livelySdk = Join-Path $livelyRoot '.sdk'
$livelyData = Join-Path $livelyRoot 'runtime/data'
$livelyWallpaper = Join-Path $livelyData 'Library/wallpapers/chat-bot'

if (!(Test-Path -LiteralPath $livelyExe)) { throw 'Build is missing. Run Build-Lively.ps1 first.' }
if (!(Test-Path -LiteralPath (Join-Path $livelyBuild 'plugins/WebView2/Lively.Player.WebView2.exe'))) {
    throw 'WebView2 player is missing. Run Build-Lively.ps1 first.'
}
$livelyOtherProcesses = @(Get-Process -Name Lively -ErrorAction SilentlyContinue | Where-Object {
    !$_.Path -or $_.Path -ne $livelyExe
})
if ($livelyOtherProcesses.Count) { throw 'Exit the official Lively from its tray menu before starting this version.' }

Invoke-WebRequest -Uri $Url -TimeoutSec 5 -UseBasicParsing | Out-Null
$env:DOTNET_ROOT = $livelySdk
$env:DOTNET_ROOT_X64 = $livelySdk
$env:LIVELY_DATA_DIR = $livelyData
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
New-Item -ItemType Directory -Path $livelyWallpaper -Force | Out-Null
$livelySettingsPath = Join-Path $livelyData 'Settings.json'
if (!(Test-Path -LiteralPath $livelySettingsPath)) {
    [ordered]@{
        AppVersion = '2.2.1.5'
        IsFirstRun = $false
        IsUpdated = $false
        Startup = $false
        InputForward = 2
        MouseInputMovAlways = $false
        WallpaperDir = (Join-Path $livelyData 'Library')
        WebBrowser = 'webview2'
        WebDebugPort = ''
    } | ConvertTo-Json | Set-Content -LiteralPath $livelySettingsPath -Encoding utf8
}
[ordered]@{
    AppVersion = '2.2.1.5'
    Title = 'Chat Bot Desktop'
    Type = 3
    FileName = $Url
    IsAbsolutePath = $true
    Version = 0
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $livelyWallpaper 'LivelyInfo.json') -Encoding utf8

if (!(Get-Process -Name Lively -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $livelyExe })) {
    Start-Process -FilePath $livelyExe -ArgumentList @('app', '--showApp', 'false') -WorkingDirectory $livelyBuild -WindowStyle Hidden
}
$livelyPipeName = 'Grpc_LIVELY:DESKTOPWALLPAPERSYSTEM' + [Environment]::UserName
$livelyDeadline = [DateTime]::UtcNow.AddSeconds(20)
$livelyReady = $false
do {
    $livelyPipe = [IO.Pipes.NamedPipeClientStream]::new('.', $livelyPipeName, [IO.Pipes.PipeDirection]::InOut)
    try { $livelyPipe.Connect(300); $livelyReady = $true } catch { Start-Sleep -Milliseconds 200 } finally { $livelyPipe.Dispose() }
} until ($livelyReady -or [DateTime]::UtcNow -ge $livelyDeadline)
if (!$livelyReady) { throw 'Lively did not become ready. Inspect runtime/data/logs.' }
Start-Process -FilePath $livelyExe -ArgumentList @('setwp', '--file', ('"' + $livelyWallpaper + '"')) -WorkingDirectory $livelyBuild -WindowStyle Hidden -Wait
if (!$Background -and (Test-Path -LiteralPath (Join-Path $livelyBuild 'plugins/UI/Lively.UI.WinUI.exe'))) {
    Start-Process -FilePath $livelyExe -ArgumentList @('app', '--showApp', 'true') -WorkingDirectory $livelyBuild -WindowStyle Hidden -Wait
}
Write-Output 'Patched Lively started. Left-click and drag the desktop UI to test it.'
