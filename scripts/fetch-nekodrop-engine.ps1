<#
.SYNOPSIS
    Fetch official zheznanohana/nekodrop release metadata & runtime package into ./runtime/
    with SHA-256 verification and full upstream license preservation.

.DESCRIPTION
    MeepSend never commits upstream binaries or vendor Wi-Fi firmware into Git.
    This helper fetches official releases strictly from https://github.com/zheznanohana/nekodrop/releases
    and keeps all upstream licenses/ notices intact for GPL-2.0-only compliance.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\fetch-nekodrop-engine.ps1
    powershell -ExecutionPolicy Bypass -File .\scripts\fetch-nekodrop-engine.ps1 -Tag v3.6.0
#>

[CmdletBinding()]
param(
    [string]$Tag = 'latest',
    [string]$OutDir = (Join-Path $PSScriptRoot '..\runtime')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Repo = 'zheznanohana/nekodrop'
$ApiUrl = if ($Tag -eq 'latest') {
    "https://api.github.com/repos/$Repo/releases/latest"
} else {
    "https://api.github.com/repos/$Repo/releases/tags/$Tag"
}

Write-Host "[MeepSend] Querying official GitHub Release: $ApiUrl" -ForegroundColor Cyan
$headers = @{ 'User-Agent' = 'MeepSend-Engine-Fetcher/0.1' }
$release = Invoke-RestMethod -Uri $ApiUrl -Headers $headers

Write-Host "[MeepSend] Found upstream release: $($release.tag_name) ($($release.name))" -ForegroundColor Green

$zipAsset = $release.assets | Where-Object { $_.name -match '^nekodrop-.*\.zip$' -and $_.name -notmatch 'symbols|pdb' } | Select-Object -First 1
$setupAsset = $release.assets | Where-Object { $_.name -match '^nekodrop-.*-setup\.exe$' } | Select-Object -First 1
$shaAsset = $release.assets | Where-Object { $_.name -match 'SHA256|checksums' } | Select-Object -First 1

$targetAsset = if ($zipAsset) { $zipAsset } else { $setupAsset }
if (-not $targetAsset) {
    throw "No official release package asset found in $($release.tag_name)."
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$downloadPath = Join-Path $OutDir $targetAsset.name

Write-Host "[MeepSend] Downloading $($targetAsset.name) ($([math]::Round($targetAsset.size / 1MB, 2)) MB)..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $targetAsset.browser_download_url -OutFile $downloadPath -Headers $headers

$actualHash = (Get-FileHash -Path $downloadPath -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Host "[MeepSend] SHA-256: $actualHash" -ForegroundColor DarkGray

if ($shaAsset) {
    $shaText = (Invoke-WebRequest -Uri $shaAsset.browser_download_url -Headers $headers).Content
    $escapedName = [regex]::Escape($targetAsset.name)
    if ($shaText -match "([0-9a-fA-F]{64})\s+\*?$escapedName") {
        $expectedHash = $Matches[1].ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            Remove-Item -Force $downloadPath
            throw "SHA-256 mismatch! Expected $expectedHash, got $actualHash."
        }
        Write-Host "[MeepSend] SHA-256 verified against official $($shaAsset.name)." -ForegroundColor Green
    } else {
        Write-Warning "Could not find entry for $($targetAsset.name) inside $($shaAsset.name). Please verify manually."
    }
}

if ($downloadPath -like '*.zip') {
    $extractDir = Join-Path $OutDir 'nekodrop'
    if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }
    Expand-Archive -Path $downloadPath -DestinationPath $extractDir -Force
    Write-Host "[MeepSend] Extracted engine to: $extractDir" -ForegroundColor Green
    Write-Host "[MeepSend] Remember: keep $extractDir\licenses\ intact when redistributing (GPL-2.0-only)." -ForegroundColor Yellow
} else {
    Write-Host "[MeepSend] Downloaded official installer to: $downloadPath" -ForegroundColor Green
    Write-Host '[MeepSend] Run the installer to register NekoDropService, then select "On-Demand" mode in MeepSend.' -ForegroundColor Yellow
}
