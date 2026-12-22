# 登录 Windows 后等待本地网页就绪，再后台启动项目壁纸，不打开管理窗口。
param(
    [string]$Url = 'http://127.0.0.1:3457/frontend'
)

$ErrorActionPreference = 'Stop'
$deadline = [DateTime]::UtcNow.AddMinutes(10)
$logDirectory = Join-Path $PSScriptRoot 'runtime'
New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
$logPath = Join-Path $logDirectory 'startup.log'
try {
    $ready = $false
    do {
        try {
            $response = Invoke-WebRequest -Uri $Url -TimeoutSec 5 -UseBasicParsing
            $ready = $response.StatusCode -eq 200
        } catch { $ready = $false }
        if (!$ready) { Start-Sleep -Seconds 3 }
    } until ($ready -or [DateTime]::UtcNow -ge $deadline)
    if (!$ready) { throw 'Local frontend was not ready within 10 minutes.' }
    & (Join-Path $PSScriptRoot 'Start-Lively.ps1') -Url $Url -Background
    ('{0:o} Wallpaper startup completed.' -f [DateTime]::Now) | Set-Content -LiteralPath $logPath -Encoding UTF8
} catch {
    ('{0:o} {1}' -f [DateTime]::Now, $_.Exception.Message) | Set-Content -LiteralPath $logPath -Encoding UTF8
    exit 1
}
