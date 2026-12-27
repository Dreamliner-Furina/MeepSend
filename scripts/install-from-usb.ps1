<#
.SYNOPSIS
    MeepSend 全离线 U 盘一键部署脚本（适用于断网或无法访问 GitHub 的会议室 Windows 大屏）。

.DESCRIPTION
    请将本脚本与以下文件放在 U 盘同一个文件夹中（例如 E:\MeepSend-USB\）：
      - MeepSend_*_x64-setup.exe                  (必需：MeepSend 安装包)
      - nekodrop-*-setup.exe 或 nekodrop-*.zip    (必需：上游离线无线电引擎)
      - MicrosoftEdgeWebView2RuntimeInstallerX64.exe (可选：断网 Windows 10 建议带上)
      - check-board-hardware.ps1                  (可选：硬件体检脚本)

    在会议室大屏上右键本文件 ->「使用 PowerShell 运行」（或在管理员 PowerShell 中执行）：
      powershell -ExecutionPolicy Bypass -File .\install-from-usb.ps1
#>

[CmdletBinding()]
param(
    [switch]$SkipHardwareCheck
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$KitDir = $PSScriptRoot

function Test-IsAdmin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($id)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Test-WebView2Installed {
    $keys = @(
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    )
    foreach ($k in $keys) {
        if (Test-Path $k) {
            $pv = (Get-ItemProperty -Path $k -Name pv -ErrorAction SilentlyContinue).pv
            if ($pv -and $pv -ne '0.0.0.0') { return $true }
        }
    }
    return $false
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '     MeepSend 会议室大屏 · U 盘本地离线安装向导 (零联网)' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host "当前离线包目录: $KitDir" -ForegroundColor DarkGray
Write-Host ''

if (-not (Test-IsAdmin)) {
    Write-Host '[提示] 建议以“管理员身份”运行，以便顺利安装 MeepSend 及注册 NekoDropService。' -ForegroundColor Yellow
    Write-Host '       如后续弹出 UAC 权限确认框，请点击「是」。' -ForegroundColor Yellow
    Write-Host ''
}

# [1/4] Optional read-only hardware check
$hwScript = Join-Path $KitDir 'check-board-hardware.ps1'
if (-not $SkipHardwareCheck -and (Test-Path $hwScript)) {
    Write-Host '[1/4] 正在运行会议室大屏硬件只读体检...' -ForegroundColor Cyan
    & $hwScript
    Write-Host ''
} else {
    Write-Host '[1/4] 已跳过硬件体检（未找到 check-board-hardware.ps1 或指定了 -SkipHardwareCheck）。' -ForegroundColor DarkGray
}

# [2/4] Check / install WebView2 Runtime offline (for air-gapped Windows 10)
Write-Host '[2/4] 检查 Microsoft Edge WebView2 运行库...' -ForegroundColor Cyan
if (Test-WebView2Installed) {
    Write-Host '      已检测到 WebView2 运行库，无需重复安装。' -ForegroundColor Green
} else {
    $wv2 = Get-ChildItem -Path $KitDir -Filter 'MicrosoftEdgeWebView2*Installer*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($wv2) {
        Write-Host "      未检测到 WebView2，正在离线安装: $($wv2.Name) ..." -ForegroundColor Yellow
        Start-Process -FilePath $wv2.FullName -ArgumentList '/silent', '/install' -Wait
        Write-Host '      WebView2 离线安装完成。' -ForegroundColor Green
    } else {
        Write-Warning '未检测到系统 WebView2，且 U 盘中未放入 MicrosoftEdgeWebView2RuntimeInstallerX64.exe。若当前大屏断网，安装 MeepSend 界面可能无法启动，建议在联网电脑下载微软官方 Evergreen Standalone 离线包放入 U 盘后重试。'
    }
}

# [3/4] Install MeepSend desktop app
Write-Host '[3/4] 查找并安装 MeepSend 桌面主程序...' -ForegroundColor Cyan
$meepSetup = Get-ChildItem -Path $KitDir -Filter 'MeepSend*setup*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $meepSetup) {
    throw "未在 $KitDir 中找到 MeepSend_*_x64-setup.exe！请先从 GitHub Releases 下载并拷入此目录。"
}
Write-Host "      启动安装程序: $($meepSetup.Name)（请在向导中点击「下一步」完成安装）" -ForegroundColor Green
Start-Process -FilePath $meepSetup.FullName -Wait

# [4/4] Install or extract nekodrop radio engine offline
Write-Host '[4/4] 查找并部署离线底层无线电引擎 (nekodrop)...' -ForegroundColor Cyan
$nekoSetup = Get-ChildItem -Path $KitDir -Filter 'nekodrop*setup*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
$nekoZip   = Get-ChildItem -Path $KitDir -Filter 'nekodrop*.zip' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch 'symbols|pdb' } | Select-Object -First 1

if ($nekoSetup) {
    Write-Host "      找到官方安装包: $($nekoSetup.Name)（推荐：自动注册 NekoDropService 服务）" -ForegroundColor Green
    Write-Host '      请在安装完成后确保无线电模式保持默认或交由 MeepSend 设为「按需模式 (On-Demand)」。' -ForegroundColor Yellow
    Start-Process -FilePath $nekoSetup.FullName -Wait
} elseif ($nekoZip) {
    $targetDir = Join-Path $env:LOCALAPPDATA 'MeepSend\runtime\nekodrop'
    Write-Host "      找到免安装压缩包: $($nekoZip.Name)，正在解压至: $targetDir" -ForegroundColor Green
    New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
    Expand-Archive -Path $nekoZip.FullName -DestinationPath $targetDir -Force
    Write-Host '      已保留压缩包内 licenses\ 许可证声明（GPL-2.0-only 合规）。' -ForegroundColor DarkGray
} else {
    Write-Warning "未在 $KitDir 中找到 nekodrop-*-setup.exe 或 nekodrop-*.zip。MeepSend 界面已可打开预览，但离线收发苹果/小米文件前请补装 nekodrop 引擎。"
}

# Final verification of auto-discovered engine paths (matches src-tauri/src/runtime.rs)
Write-Host ''
Write-Host '------------------------------------------------------------' -ForegroundColor Cyan
$candidates = @(
    (Join-Path $env:ProgramFiles 'MeepSend\runtime\nekodrop\nekodrop-engine.exe'),
    (Join-Path $env:ProgramFiles 'MeepSend\nekodrop-engine.exe'),
    (Join-Path $env:ProgramFiles 'nekodrop\nekodrop-engine.exe'),
    (Join-Path $env:LOCALAPPDATA 'MeepSend\runtime\nekodrop\nekodrop-engine.exe'),
    'D:\nekodrop\nekodrop-engine.exe',
    'E:\nekodrop\nekodrop-engine.exe'
)
$svcProp = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\NekoDropService' -Name ImagePath -ErrorAction SilentlyContinue
if ($svcProp -and $svcProp.ImagePath -match '([^"]+nekodrop-engine\.exe)') {
    $candidates = @($Matches[1]) + $candidates
}
$foundEngine = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

if ($foundEngine) {
    Write-Host "[就绪] 已检测到离线引擎: $foundEngine" -ForegroundColor Green
    Write-Host '       现在可以直接双击桌面「MeepSend」图标，打开大屏蓝牙和 Wi-Fi 开关开始使用！' -ForegroundColor Green
} else {
    Write-Host '[提醒] 暂未在默认路径扫描到 nekodrop-engine.exe。' -ForegroundColor Yellow
    Write-Host '       如果你将 nekodrop 安装到了自定义目录，请将其目录拷贝至:' -ForegroundColor Yellow
    Write-Host "       $env:LOCALAPPDATA\MeepSend\runtime\nekodrop\" -ForegroundColor Yellow
}
Write-Host '------------------------------------------------------------' -ForegroundColor Cyan
Write-Host ''
Read-Host '按回车键关闭窗口'
