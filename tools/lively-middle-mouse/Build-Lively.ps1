# 构建、测试并组装 Lively 中键修改版，同时导出可重复应用的源码补丁。
param([switch]$SkipTests)
$ErrorActionPreference = 'Stop'
$livelyRoot = $PSScriptRoot
$livelySource = Join-Path $livelyRoot 'source'
$livelyDotnet = Join-Path $livelyRoot '.sdk/dotnet.exe'
$livelyBuild = Join-Path $livelyRoot 'build'
if (!(Test-Path -LiteralPath $livelyDotnet)) { throw 'Local .NET 9 SDK is missing from .sdk.' }
if (!(Test-Path -LiteralPath (Join-Path $livelySource 'src/Lively/Lively/Lively.csproj'))) { throw 'Lively source checkout is missing.' }
$env:DOTNET_CLI_HOME = Join-Path $livelyRoot '.dotnet-home'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
$env:NUGET_PACKAGES = Join-Path $livelyRoot '.nuget'

& $livelyDotnet build (Join-Path $livelySource 'src/Lively/Lively/Lively.csproj') -c Release -p:Platform=x64 -o $livelyBuild -clp:ErrorsOnly
if ($LASTEXITCODE -ne 0) { throw 'Lively core build failed.' }
& $livelyDotnet build (Join-Path $livelySource 'src/Lively/Lively.UI.WinUI/Lively.UI.WinUI.csproj') -c Release -r win-x64 -p:Platform=x64 -o (Join-Path $livelyBuild 'plugins/UI') -clp:ErrorsOnly
if ($LASTEXITCODE -ne 0) { throw 'Lively UI build failed.' }

$livelyPackage = Get-AppxPackage -Name '12030rocksdanister.LivelyWallpaper' | Select-Object -First 1
if ($livelyPackage) {
    foreach ($livelyPlugin in @('WebView2', 'Watchdog', 'Mpv')) {
        $livelyPluginPath = Join-Path $livelyPackage.InstallLocation ('Build/Plugins/' + $livelyPlugin)
        if (Test-Path -LiteralPath $livelyPluginPath) {
            Copy-Item -LiteralPath $livelyPluginPath -Destination (Join-Path $livelyBuild 'plugins') -Recurse -Force
        }
    }
    $livelyBundle = Join-Path $livelyPackage.InstallLocation 'Build/Bundle'
    if (Test-Path -LiteralPath $livelyBundle) { Copy-Item -LiteralPath $livelyBundle -Destination $livelyBuild -Recurse -Force }
}
foreach ($livelyPlayer in @('WebView2/Lively.Player.WebView2.exe', 'Watchdog/Lively.Watchdog.exe')) {
    if (!(Test-Path -LiteralPath (Join-Path $livelyBuild ('plugins/' + $livelyPlayer)))) {
        throw ('Player resource is missing: ' + $livelyPlayer)
    }
}

& $livelyDotnet build (Join-Path $livelyRoot 'tests/RestorePlayer.csproj') -c Release -p:Platform=x64 -o (Join-Path $livelyBuild 'plugins/WebView2') -clp:ErrorsOnly
if ($LASTEXITCODE -ne 0) { throw 'Framework WebView2 player build failed.' }

if (!$SkipTests) {
    & $livelyDotnet build (Join-Path $livelyRoot 'tests/Tests.csproj') -c Release -clp:ErrorsOnly
    if ($LASTEXITCODE -ne 0) { throw 'Regression test build failed.' }
    & $livelyDotnet (Join-Path $livelyRoot 'tests/bin/Release/net9.0-windows10.0.18362.0/Tests.dll')
    if ($LASTEXITCODE -ne 0) { throw 'Mouse regression checks failed.' }
}
& git -C $livelySource diff --check
if ($LASTEXITCODE -ne 0) { throw 'Patch whitespace check failed.' }
$livelyPatchPath = Join-Path $livelyRoot 'lively-middle-mouse.patch'
& git -C $livelySource add --intent-to-add src/Lively/Lively.Player.WebView2/DesktopMouseInput.cs
& git -C $livelySource add --intent-to-add src/Lively/Lively.Player.WebView2/DesktopKeyboardFocus.cs src/Lively/Lively.Player.WebView2/DesktopKeyboardBridge.js
& git -C $livelySource diff --binary "--output=$livelyPatchPath"
if ($LASTEXITCODE -ne 0) { throw 'Patch export failed.' }
Write-Output 'Build, tests and patch export completed.'
