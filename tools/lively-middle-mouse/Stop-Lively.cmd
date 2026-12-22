@rem 优雅退出项目专用 Lively 修改版。
@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Stop-Lively.ps1"
if errorlevel 1 pause
