# Contributing to MeepSend

欢迎为 **MeepSend** 贡献代码、硬件实测报告或大屏体验改进！

## 开发环境要求

- **前端预览与开发（macOS / Windows / Linux）**：Node.js 22+
  ```bash
  cd ui
  npm ci
  npm run dev
  ```
- **Rust 单网卡协调器测试**：Rust Stable
  ```bash
  cargo test --manifest-path crates/meepsend-coordinator/Cargo.toml --all-targets
  ```
- **Windows 安装包打包（Windows 10/11 x64）**：Node.js 22+、Rust Stable、Visual Studio 2022 C++ Build Tools
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\build-windows-installer.ps1
  ```

## 开源合规红线（提交 PR 前请务必核对）

1. **许可协议一致**：本项目采用 **`GPL-2.0-only`**，所有新增 Rust / TypeScript 源码文件请保留 `SPDX-License-Identifier: GPL-2.0-only` 文件头。
2. **Rust 依赖兼容性**：切勿向 `GPL-2.0-only` Rust crate 中引入 `GPL-3.0-only` 或纯 `Apache-2.0`（不含 MIT 双许可）依赖，避免与 GPLv2 静态链接冲突。
3. **禁止提交二进制与固件**：严禁向仓库提交 `.exe`、`.dll`、厂商 Wi-Fi 固件文件或带版权风险的字体文件。
4. **脱敏提交诊断日志**：提交会议室硬件报告前，请确认不含公司内网 SSID、个人姓名或完整 MAC 地址。
