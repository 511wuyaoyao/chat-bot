REM 本文件用于在 Windows 登录后启动本机 OpenSearch 和项目开发服务。
@echo off
cd /d "%~dp0"
title QQ-Bot Dev Server
if exist "%~dp0openSearch\opensearch-3.9.0\bin\opensearch.bat" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $root=Join-Path '%~dp0' 'openSearch\opensearch-3.9.0'; function Ready { try { $node=(curl.exe --noproxy '*' --silent --fail --max-time 2 'http://127.0.0.1:9200' | ConvertFrom-Json); return ($node.version.distribution -eq 'opensearch') } catch { return $false } }; if (-not (Ready)) { $env:OPENSEARCH_JAVA_HOME=Join-Path $root 'jdk'; Start-Process -FilePath 'cmd.exe' -ArgumentList '/d','/c',(Join-Path $root 'bin\opensearch.bat') -WorkingDirectory $root -WindowStyle Hidden }; for ($i=0; $i -lt 90 -and -not (Ready); $i++) { Start-Sleep -Seconds 1 }; if (-not (Ready)) { Write-Warning 'OpenSearch did not become ready on 127.0.0.1:9200' }"
) else (
  echo OpenSearch installation not found; starting QQ-Bot only.
)
npm run dev
pause
