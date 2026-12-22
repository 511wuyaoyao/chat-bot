@rem 启动项目专用 Lively 修改版，并在错误时保留窗口显示原因。
@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-Lively.ps1"
if errorlevel 1 pause
