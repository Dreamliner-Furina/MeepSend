# Changelog

All notable changes to **MeepSend** will be documented in this file.

## v0.1.0 (2026-12-27)

### Highlights
- **Single-NIC Offline Coordinator (`crates/meepsend-coordinator`)**:
  - `SingleNicCoordinator`: 5-phase mutual-exclusion and auto-yield scheduler coordinating Apple AirDrop (AWDL via `NekoDropService`) and Xiaomi/Android MTA v1 (Wi-Fi Direct / STA) over a single built-in Windows Wi-Fi adapter.
  - `RssiFence`: 5-sample sliding-window BLE RSSI proximity fence with 4 meeting-room presets (`-58 / -68 / -82 / -127 dBm`) to block adjacent-room accidental transfers.
  - `SessionVault`: isolated meeting-session storage with filename path-traversal sanitization and one-click burn-after-meeting purge.
- **Google Native Material 3 Expressive UI (`ui/`)**:
  - Flat tonal surfaces (zero frosted glass), 4 Google Material seed palettes (`Google Blue`, `Material Purple`, `Sage Green`, `Terracotta`), instant Light/Dark mode switching, Android 16 3px segmented file stack, M3 52×32 switches, and connected segmented RSSI control.
  - Built-in meeting-room interactive simulator for zero-hardware preview on macOS/Windows/Linux.
- **Copyright-Free Editorial Serif Icon**:
  - Vector `Meep` wordmark extracted from **STIX Two Text** (`SIL Open Font License 1.1`), shipped as SVG, PNG, and multi-resolution Windows `.ico`.
- **Windows Desktop Shell & Installer (`src-tauri/`, `scripts/`, `.github/workflows/`)**:
  - Windows `\\.\pipe\nekodrop` control pipe bridge and `nekodrop-engine.exe` runtime detector/supervisor.
  - Read-only meeting-board hardware diagnostic script (`scripts/check-board-hardware.ps1`) and SHA-256 verified official engine fetcher (`scripts/fetch-nekodrop-engine.ps1`).
  - Automated Windows x64 NSIS `.exe` installer build via GitHub Actions (`ci.yml`, `release.yml`) and local Windows build script (`scripts/build-windows-installer.ps1`).
  - Dual-layer Word manual (`MeepSend使用说明.docx`): 1-page zero-jargon quick sheet + deep technical & deployment handbook.
