<#
.SYNOPSIS
    Build the directly installable Windows x64 NSIS setup (.exe) locally on Windows.

.DESCRIPTION
    Prerequisites on Windows 10/11 x64:
      - Node.js 20+ (node / npm)
      - Rust toolchain (rustup / cargo) + Visual Studio 2022 C++ Build Tools
    Outputs:
      - dist\MeepSend_<version>_x64-setup.exe
      - dist\SHA256SUMS.txt

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\build-windows-installer.ps1
#>

[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root
try {
    foreach ($tool in @('node', 'npm', 'cargo')) {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
            throw "Missing required build tool: '$tool'. Please install Node.js 22+ and Rust (rustup) first."
        }
    }

    Write-Host '[1/4] Running Rust coordinator unit tests...' -ForegroundColor Cyan
    cargo test --manifest-path crates/meepsend-coordinator/Cargo.toml --all-targets

    Write-Host '[2/4] Installing UI dependencies...' -ForegroundColor Cyan
    Push-Location ui
    try {
        if (Test-Path package-lock.json) { npm ci } else { npm install }
    } finally {
        Pop-Location
    }

    Write-Host '[3/4] Building Windows x64 NSIS installer (.exe)...' -ForegroundColor Cyan
    npx --yes @tauri-apps/cli@2 build --bundles nsis

    Write-Host '[4/4] Staging installer and SHA-256 checksums into .\dist\ ...' -ForegroundColor Cyan
    $distDir = Join-Path $Root 'dist'
    New-Item -ItemType Directory -Force -Path $distDir | Out-Null
    $nsisDir = Join-Path $Root 'src-tauri\target\release\bundle\nsis'
    $exes = Get-ChildItem -Path $nsisDir -Filter '*.exe'
    if ($exes.Count -eq 0) {
        throw "No .exe installer found under $nsisDir"
    }

    $shaFile = Join-Path $distDir 'SHA256SUMS.txt'
    if (Test-Path $shaFile) { Remove-Item -Force $shaFile }
    foreach ($exe in $exes) {
        $dest = Join-Path $distDir $exe.Name
        Copy-Item $exe.FullName -Destination $dest -Force
        $hash = (Get-FileHash -Path $dest -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $($exe.Name)" | Out-File -FilePath $shaFile -Append -Encoding utf8
        Write-Host "  -> Ready: $dest" -ForegroundColor Green
        Write-Host "     SHA-256: $hash" -ForegroundColor DarkGray
    }
} finally {
    Pop-Location
}
