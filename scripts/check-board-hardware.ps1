<#
.SYNOPSIS
    MeepSend Step-0 Read-Only Meeting Board Hardware Diagnostic Script.
    会议室大屏一体机只读硬件体检脚本（不修改任何驱动、注册表或系统配置）。

.DESCRIPTION
    Inspects:
      1. Windows version & build (requires Windows 10 2004 / Build 19041+ x64)
      2. Built-in / USB Wi-Fi adapters & PCI/USB Hardware IDs against nekodrop compatibility tiers
      3. Bluetooth adapter & WinRT BLE Peripheral Role support (critical for AirDrop & Xiaomi MTA v1)
      4. Active Ethernet / Wi-Fi topology & tailored single-NIC MeepSend readiness verdict

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\check-board-hardware.ps1
#>

[CmdletBinding()]
param(
    [switch]$Json
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'SilentlyContinue'

# Verified compatibility lookup derived from zheznanohana/nekodrop card matrix (2026-12).
$CardTable = @{
    # Intel - Diamond / Platinum
    '8086:02F0' = @{ Model = 'Intel AX201 / AC 9560 (Qu/QuZ)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：单网卡按需切换与并发均成熟稳定' }
    '8086:06F0' = @{ Model = 'Intel AX201 / AC 9560 (Qu/QuZ)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：单网卡按需切换与并发均成熟稳定' }
    '8086:34F0' = @{ Model = 'Intel AX201 / AC 9560 (Qu/QuZ)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：单网卡按需切换与并发均成熟稳定' }
    '8086:3DF0' = @{ Model = 'Intel AX201 / AC 9560 (Qu/QuZ)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：单网卡按需切换与并发均成熟稳定' }
    '8086:4DF0' = @{ Model = 'Intel AX201 / AC 9560 (Qu/QuZ)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：单网卡按需切换与并发均成熟稳定' }
    '8086:43F0' = @{ Model = 'Intel AX201 / AC 9560 (Qu/QuZ)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：单网卡按需切换与并发均成熟稳定' }
    '8086:A0F0' = @{ Model = 'Intel AX201 / AC 9560 (Qu/QuZ)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：单网卡按需切换与并发均成熟稳定' }
    '8086:2723' = @{ Model = 'Intel AX200'; Tier = 'Diamond'; Modes = 'Concurrent / On-Demand'; Note = '极佳：注意实测同卡蓝牙共存稳定性 (Issue #662)' }
    '8086:2725' = @{ Model = 'Intel AX210'; Tier = 'Platinum'; Modes = 'Concurrent / On-Demand'; Note = '极佳：按需模式单卡切换非常稳定' }
    '8086:7AF0' = @{ Model = 'Intel AX211 / AX411 (So)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：主流大屏 OPS 常见型号' }
    '8086:7A70' = @{ Model = 'Intel AX211 / AX411 (So)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：主流大屏 OPS 常见型号' }
    '8086:51F0' = @{ Model = 'Intel AX211 / AX411 (So)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：主流大屏 OPS 常见型号' }
    '8086:51F1' = @{ Model = 'Intel AX211 / AX411 (So)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：主流大屏 OPS 常见型号' }
    '8086:54F0' = @{ Model = 'Intel AX211 / AX411 (So)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：主流大屏 OPS 常见型号' }
    '8086:7F70' = @{ Model = 'Intel AX211 / AX411 (So)'; Tier = 'Diamond/Platinum'; Modes = 'Concurrent / On-Demand'; Note = '推荐：主流大屏 OPS 常见型号' }
    '8086:7740' = @{ Model = 'Intel AX203 / AX211 / BE201 (Arrow Lake)'; Tier = 'Platinum/Silver'; Modes = 'Concurrent / On-Demand'; Note = '支持良好，请核对子系统 ID' }
    '8086:7E40' = @{ Model = 'Intel AX211 (Meteor Lake Ma)'; Tier = 'Silver'; Modes = 'Concurrent / On-Demand'; Note = '可用，按需模式较稳' }
    '8086:272B' = @{ Model = 'Intel BE200 (Wi-Fi 7)'; Tier = 'Silver'; Modes = 'Concurrent (Exp) / On-Demand'; Note = '按需模式推荐，实测约 32 MB/s' }
    '8086:A840' = @{ Model = 'Intel BE201 / AX211 (Lunar Lake)'; Tier = 'Silver/Bronze'; Modes = 'On-Demand'; Note = '实验性支持' }
    '8086:E440' = @{ Model = 'Intel BE211 / AX211 (Panther Lake)'; Tier = 'Silver'; Modes = 'On-Demand'; Note = '实验性支持' }
    '8086:A370' = @{ Model = 'Intel AC 9560 (Jefferson Peak)'; Tier = 'Silver'; Modes = 'On-Demand'; Note = '实验性按需支持' }

    # MediaTek
    '14C3:7922' = @{ Model = 'MediaTek MT7922 / AMD RZ616'; Tier = 'Diamond'; Modes = 'Concurrent (5GHz) / On-Demand'; Note = '速度极佳，但个别机型存在交还 Code 10 风险 (#620)，务必先做系统还原点并实测反复切卡' }
    '14C3:0616' = @{ Model = 'MediaTek MT7922 / AMD RZ616'; Tier = 'Diamond'; Modes = 'Concurrent (5GHz) / On-Demand'; Note = '同 MT7922，建议先实测多次交还稳定性' }
    '0B48:7922' = @{ Model = 'MediaTek MT7922 (OEM)'; Tier = 'Diamond'; Modes = 'Concurrent (5GHz) / On-Demand'; Note = '同 MT7922，建议先实测多次交还稳定性' }
    '14C3:7925' = @{ Model = 'MediaTek MT7925 / AMD RZ717'; Tier = 'Diamond'; Modes = 'Concurrent (5GHz) / On-Demand'; Note = '支持良好' }
    '14C3:0717' = @{ Model = 'MediaTek MT7925 / AMD RZ717'; Tier = 'Diamond'; Modes = 'Concurrent (5GHz) / On-Demand'; Note = '支持良好' }
    '14C3:7902' = @{ Model = 'MediaTek MT7902'; Tier = 'Platinum'; Modes = 'Concurrent (5GHz) / On-Demand'; Note = '支持良好' }
    '14C3:7920' = @{ Model = 'MediaTek MT7920'; Tier = 'Platinum'; Modes = 'Concurrent (5GHz) / On-Demand'; Note = '支持良好，5GHz 并发与交还已验证' }
    '14C3:7961' = @{ Model = 'MediaTek MT7921 / AMD RZ608'; Tier = 'Silver'; Modes = 'On-Demand'; Note = '仅按需模式，契合 MeepSend 单卡调度' }
    '14C3:0608' = @{ Model = 'MediaTek MT7921 / AMD RZ608'; Tier = 'Silver'; Modes = 'On-Demand'; Note = '仅按需模式，契合 MeepSend 单卡调度' }
    '14C3:7927' = @{ Model = 'MediaTek MT7927 / AMD RZ738'; Tier = 'Silver'; Modes = 'On-Demand'; Note = '实验性按需支持' }

    # Realtek PCIe
    '10EC:C852' = @{ Model = 'Realtek RTL8852CE'; Tier = 'Gold'; Modes = 'On-Demand'; Note = '按需模式稳定，契合 MeepSend 单卡方案' }
    '10EC:8922' = @{ Model = 'Realtek RTL8922AE (Wi-Fi 7)'; Tier = 'Gold'; Modes = 'On-Demand'; Note = '按需模式实测 22-33 MB/s' }
    '10EC:892B' = @{ Model = 'Realtek RTL8922AE-VS'; Tier = 'Bronze'; Modes = 'On-Demand'; Note = '需实机双向与交还测试' }
    '10EC:B852' = @{ Model = 'Realtek RTL8852BE'; Tier = 'Silver'; Modes = 'On-Demand'; Note = '按需模式实测 32-40 MB/s' }
    '10EC:B85B' = @{ Model = 'Realtek RTL8852BE (B85B)'; Tier = 'Bronze'; Modes = 'On-Demand'; Note = '实验性支持' }
    '10EC:C822' = @{ Model = 'Realtek RTL8822CE'; Tier = 'Silver'; Modes = 'On-Demand'; Note = '按需模式可用' }
    '10EC:C821' = @{ Model = 'Realtek RTL8821CE'; Tier = 'Silver'; Modes = 'On-Demand'; Note = '按需模式可用' }

    # Realtek USB
    '2357:0150' = @{ Model = 'Realtek RTL8832CU / RTL8852CU (USB)'; Tier = 'Gold'; Modes = 'On-Demand (WinUSB)'; Note = 'USB 专用卡首选，不碰内置网卡' }
    '0BDA:C820' = @{ Model = 'Realtek RTL8821CU (USB)'; Tier = 'Silver'; Modes = 'On-Demand (WinUSB)'; Note = '需禁用卡自带蓝牙并外接 BLE 适配器' }
    '0BDA:C811' = @{ Model = 'Realtek RTL8811CU (USB)'; Tier = 'Silver'; Modes = 'On-Demand (WinUSB)'; Note = '实验性 USB 支持' }

    # Qualcomm (PR #670 experimental)
    '17CB:1107' = @{ Model = 'Qualcomm WCN7850 / FastConnect 7800'; Tier = 'Experimental (PR #670)'; Modes = 'On-Demand'; Note = '上游刚提交实验性 qcaradio PR，尚未正式合并' }
}

function Get-OsReport {
    $os = Get-CimInstance Win32_OperatingSystem
    $build = [int]$os.BuildNumber
    $arch = $os.OSArchitecture
    $ok = ($build -ge 19041) -and ($arch -match '64')
    return [pscustomobject]@{
        Caption    = $os.Caption
        Version    = $os.Version
        Build      = $build
        Arch       = $arch
        Compatible = $ok
    }
}

function Get-WifiReport {
    $results = @()
    $pnp = Get-PnpDevice -Class Net -PresentOnly | Where-Object {
        $_.InstanceId -match '^(PCI|USB)\\' -and (
            $_.FriendlyName -match 'Wi-Fi|WiFi|Wireless|WLAN|802\.11|AX20|AX21|AX41|BE20|BE21|9560|MT79|RZ6|RZ7|RTL88|RTL89|Qualcomm|FastConnect|Broadcom|Killer'
        )
    }

    foreach ($dev in $pnp) {
        $vid = $null; $pid = $null; $bus = 'Unknown'
        if ($dev.InstanceId -match 'PCI\\VEN_([0-9A-Fa-f]{4})&DEV_([0-9A-Fa-f]{4})') {
            $bus = 'PCIe/CNVi'
            $vid = $Matches[1].ToUpperInvariant()
            $pid = $Matches[2].ToUpperInvariant()
        } elseif ($dev.InstanceId -match 'USB\\VID_([0-9A-Fa-f]{4})&PID_([0-9A-Fa-f]{4})') {
            $bus = 'USB'
            $vid = $Matches[1].ToUpperInvariant()
            $pid = $Matches[2].ToUpperInvariant()
        }

        $key = if ($vid -and $pid) { "$vid`:$pid" } else { 'UNKNOWN' }
        $match = $CardTable[$key]

        $driver = Get-CimInstance Win32_PnPSignedDriver | Where-Object { $_.DeviceID -eq $dev.InstanceId } | Select-Object -First 1

        $results += [pscustomobject]@{
            Name           = $dev.FriendlyName
            Bus            = $bus
            HardwareId     = $key
            InstanceId     = $dev.InstanceId
            Status         = $dev.Status
            DriverProvider = if ($driver) { $driver.DriverProviderName } else { 'Unknown' }
            DriverVersion  = if ($driver) { $driver.DriverVersion } else { 'Unknown' }
            Supported      = ($null -ne $match)
            MatchedModel   = if ($match) { $match.Model } else { '未在 AirDrop AWDL 列表内' }
            Tier           = if ($match) { $match.Tier } else { 'Unsupported (仅可用小米/局域网)' }
            Modes          = if ($match) { $match.Modes } else { 'LAN / WFD Only' }
            Note           = if ($match) { $match.Note } else { '不支持原生 AirDrop AWDL，建议加插 RTL8832CU USB 网卡或更换 M.2 Intel AX200/AX210' }
        }
    }
    return $results
}

function Get-BluetoothReport {
    $btDevices = @(Get-PnpDevice -Class Bluetooth -PresentOnly | Where-Object {
        $_.InstanceId -match '^(USB|PCI|ACPI)\\' -and $_.FriendlyName -notmatch 'Enumerator|Transport|Protocol|A2DP|AVRCP|HFP'
    } | ForEach-Object { $_.FriendlyName })

    $winrt = [pscustomobject]@{
        Available             = $false
        IsLowEnergySupported  = $null
        IsPeripheralSupported = $null
        IsCentralSupported    = $null
        Error                 = $null
    }

    try {
        Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
        $null = [Windows.Devices.Bluetooth.BluetoothAdapter, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
        $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
            $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
        })[0]
        $asyncOp = [Windows.Devices.Bluetooth.BluetoothAdapter]::GetDefaultAsync()
        $asTask = $asTaskGeneric.MakeGenericMethod([Windows.Devices.Bluetooth.BluetoothAdapter])
        $task = $asTask.Invoke($null, @($asyncOp))
        $task.Wait(5000) | Out-Null
        $adapter = $task.Result
        if ($null -ne $adapter) {
            $winrt.Available = $true
            $winrt.IsLowEnergySupported = [bool]$adapter.IsLowEnergySupported
            $winrt.IsPeripheralSupported = [bool]$adapter.IsPeripheralRoleSupported
            $winrt.IsCentralSupported = [bool]$adapter.IsCentralRoleSupported
        } else {
            $winrt.Error = '未检测到可用的默认蓝牙适配器（可能未开启蓝牙或缺少蓝牙硬件）'
        }
    } catch {
        $winrt.Error = $_.Exception.Message
    }

    return [pscustomobject]@{
        Adapters = $btDevices
        WinRT    = $winrt
    }
}

function Get-NetworkSummary {
    $adapters = Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.InterfaceDescription -notmatch 'Loopback|Virtual|Hyper-V|WSL|TAP' }
    return @($adapters | ForEach-Object {
        [pscustomobject]@{
            Name        = $_.Name
            Description = $_.InterfaceDescription
            MediaType   = $_.MediaType
            LinkSpeed   = $_.LinkSpeed
        }
    })
}

$osReport   = Get-OsReport
$wifiReport = @(Get-WifiReport)
$btReport   = Get-BluetoothReport
$netReport  = @(Get-NetworkSummary)

$hasAirDropWifi = ($wifiReport | Where-Object { $_.Supported }).Count -gt 0
$blePeripheralOk = ($btReport.WinRT.Available -and $btReport.WinRT.IsPeripheralSupported)

$verdict = if (-not $osReport.Compatible) {
    'BLOCKED: 系统版本过低（需 Windows 10 2004 / Build 19041+ 64位 或 Windows 11）。'
} elseif (-not $hasAirDropWifi) {
    'PARTIAL: 内置无线网卡暂不支持原生 AirDrop (AWDL)，但可直接跑小米互传 (MTA v1)。如需苹果免网直传，可更换 M.2 AX200/AX210 或加插 USB RTL8832CU。'
} elseif (-not $blePeripheralOk) {
    'WARNING: 无线网卡支持 AirDrop，但蓝牙不支持 BLE 外设广播 (LE Peripheral Role) 或蓝牙未启用！手机将无法在离线状态下搜索到大屏，强烈建议配一根外置 USB BLE 5.0/5.3 延长线适配器。'
} else {
    'READY: 满足 MeepSend 单网卡纯软件方案全部硬件前提！支持苹果 AirDrop (AWDL) + 小米互传 (MTA v1) 双向离线直连。'
}

$report = [pscustomobject]@{
    Tool      = 'MeepSend Hardware Diagnostic v0.1'
    Timestamp = (Get-Date).ToString('o')
    OS        = $osReport
    WifiCards = $wifiReport
    Bluetooth = $btReport
    ActiveNet = $netReport
    Verdict   = $verdict
}

if ($Json) {
    $report | ConvertTo-Json -Depth 6
    exit 0
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '   MeepSend 会议室大屏一体机 · 硬件体检报告 (只读模式)' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''
Write-Host "[1] 操作系统: $($osReport.Caption) (Build $($osReport.Build), $($osReport.Arch))"
Write-Host "    兼容状态: $(if ($osReport.Compatible) { 'PASS' } else { 'FAIL' })" -ForegroundColor $(if ($osReport.Compatible) { 'Green' } else { 'Red' })
Write-Host ''
Write-Host '[2] 无线网卡检测:' -ForegroundColor Yellow
if ($wifiReport.Count -eq 0) {
    Write-Host '    未检测到物理无线网卡！' -ForegroundColor Red
} else {
    foreach ($w in $wifiReport) {
        $color = if ($w.Supported) { 'Green' } else { 'DarkYellow' }
        Write-Host "    - $($w.Name) [$($w.Bus) | $($w.HardwareId)]" -ForegroundColor $color
        Write-Host "      识别型号: $($w.MatchedModel) | 等级: $($w.Tier)"
        Write-Host "      支持模式: $($w.Modes) | 驱动: $($w.DriverProvider) $($w.DriverVersion)"
        Write-Host "      说明: $($w.Note)"
    }
}
Write-Host ''
Write-Host '[3] 蓝牙 & BLE 外设广播 (苹果 & 小米离线发现核心依赖):' -ForegroundColor Yellow
if ($btReport.Adapters.Count -gt 0) {
    Write-Host "    检测到蓝牙设备: $($btReport.Adapters -join ', ')"
}
if ($btReport.WinRT.Available) {
    Write-Host "    BLE 支持: $($btReport.WinRT.IsLowEnergySupported) | BLE 外设广播 (Peripheral): $($btReport.WinRT.IsPeripheralSupported) | BLE 扫描 (Central): $($btReport.WinRT.IsCentralSupported)" `
        -ForegroundColor $(if ($btReport.WinRT.IsPeripheralSupported) { 'Green' } else { 'Red' })
} else {
    Write-Host "    WinRT 蓝牙查询失败: $($btReport.WinRT.Error)" -ForegroundColor Red
}
Write-Host '    提示: 会议室大屏金属背板常严重遮挡蓝牙信号，建议实测 3-5 米距离手机能否搜到大屏。' -ForegroundColor DarkGray
Write-Host ''
Write-Host '[4] 当前活动网络连接:' -ForegroundColor Yellow
if ($netReport.Count -eq 0) {
    Write-Host '    当前无活动网络（纯离线环境，完全不影响 MeepSend 离线直连）。'
} else {
    foreach ($n in $netReport) {
        Write-Host "    - $($n.Name): $($n.Description) ($($n.MediaType), $($n.LinkSpeed))"
    }
}
Write-Host ''
Write-Host '------------------------------------------------------------' -ForegroundColor Cyan
Write-Host "综合结论: $verdict" -ForegroundColor $(if ($verdict -like 'READY*') { 'Green' } elseif ($verdict -like 'WARNING*') { 'Yellow' } else { 'Red' })
Write-Host '------------------------------------------------------------' -ForegroundColor Cyan
Write-Host '如需反馈或规划适配，可加 -Json 参数导出脱敏报告。' -ForegroundColor DarkGray
