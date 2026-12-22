# 通过 Lively 自带命令优雅退出项目内的修改版，不停止其他安装版本。
$ErrorActionPreference = 'Stop'
$livelyExe = Join-Path $PSScriptRoot 'build/Lively.exe'
$livelyProcess = Get-Process -Name Lively -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $livelyExe }
if ($livelyProcess) {
    $env:DOTNET_ROOT = Join-Path $PSScriptRoot '.sdk'
    $env:DOTNET_ROOT_X64 = $env:DOTNET_ROOT
    $env:LIVELY_DATA_DIR = Join-Path $PSScriptRoot 'runtime/data'
    Start-Process -FilePath $livelyExe -ArgumentList @('app', '--shutdown', 'true') -WorkingDirectory (Join-Path $PSScriptRoot 'build') -WindowStyle Hidden -Wait
    $livelyProcess | Wait-Process -Timeout 15
}
