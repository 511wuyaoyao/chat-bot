# 加载前台事件监听器，使用 Windows 消息循环等待通知。
param([switch]$Once, [int]$ParentId = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$source = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'Foreground.cs') -Raw -Encoding UTF8
Add-Type -TypeDefinition $source -ReferencedAssemblies System.Windows.Forms,System.Web.Extensions,System
[Foreground]::Run($Once.IsPresent, $ParentId)
