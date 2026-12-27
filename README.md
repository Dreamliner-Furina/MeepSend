<p align="center">
  <img src="assets/meepsend-icon.svg" width="112" alt="MeepSend Serif Icon">
</p>

<h1 align="center">MeepSend</h1>

<p align="center">
  <b>无需联网、手机零 App —— 面向 Windows 会议室大屏一体机的苹果 & 小米原生离线直传工具</b><br>
  Zero-internet, zero-app native file transfer between iPhone/Mac, Xiaomi/Android, and Windows meeting boards — over a single built-in Wi-Fi card.
</p>

<p align="center">
  <img alt="License: GPL-2.0-only" src="https://img.shields.io/badge/license-GPL--2.0--only-0b57d0?style=flat&labelColor=1f1f1f">
  <img alt="Platform: Windows 10/11 x64" src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0b57d0?style=flat&labelColor=1f1f1f">
  <img alt="UI: Google Material 3" src="https://img.shields.io/badge/UI-Google%20Material%203-146c2e?style=flat&labelColor=1f1f1f">
  <img alt="Protocols: AirDrop + MTA v1" src="https://img.shields.io/badge/offline%20P2P-AirDrop%20%2B%20Xiaomi%20MTA%20v1-984716?style=flat&labelColor=1f1f1f">
</p>

---

> **使用说明书（可直接打印贴在会议室大屏旁）**：参见仓库根目录 [**MeepSend使用说明.docx**](MeepSend使用说明.docx)（第 1 页为面向普通参会者的零术语极简上手页，第 2 页起为详细原理与管理员部署手册）。
>
> **大屏断网 / 无法访问 GitHub？看这里**：参见 [**本地 U 盘离线安装指南（Markdown 版）**](docs/OFFLINE_USB_INSTALL.md) 或可打印 Word 版 [**MeepSend本地U盘离线安装指南.docx**](MeepSend本地U盘离线安装指南.docx)，配合 [`scripts/install-from-usb.ps1`](scripts/install-from-usb.ps1) 全程零联网 5 分钟拷盘装完。

> **上游致谢与合规声明**  
> MeepSend 的底层离线无线电、AWDL 及互传联盟协议引擎以独立进程 IPC 解耦方式复用开源项目 [zheznanohana/nekodrop](https://github.com/zheznanohana/nekodrop)（GPL-2.0-only）。图标采用开源衬线字体 **STIX Two Text**（SIL OFL 1.1）矢量轮廓绘制，零版权风险。详细声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 核心特性

- **真正免联网、手机零 App（单内置无线网卡方案）**
  - **苹果设备（iPhone / iPad / Mac）**：原生系统「隔空投送（AirDrop / AWDL）」直连，无需连会议室 Wi-Fi、无需登录 Apple ID。
  - **小米 / Redmi（及 vivo / 荣耀 / 魅族）**：原生系统「小米互传 / 互传联盟（MTA v1）」通过 **BLE 发现 + Wi-Fi Direct 临时热点直连**，无需登录小米账号、无需路由器。
  - **单网卡智能让权调度器（`meepsend-coordinator`）**：默认由 Windows 原厂驱动持有网卡（小米 MTA v1 零延迟直连）；收到苹果唤醒自动暂停 MTA 并瞬时接管网卡运行 AWDL，传完 5 秒内快速归还；双手机并发时自动排队续传。
- **双设计语言（默认 Claude 暖纸书刊风 + 一键切回 Google 原生 Material 3）与 Windows 触控大屏专项适配**
  - **Claude 暖纸书刊风（默认）**：温润暖羊皮纸（`#F5F4ED`）与黑曜石（`#181715`）双外观抗高亮度大屏眩光，支持 `Cosmic / Alpine / Sierra` 三套强调色、零投影 1px 细描边与无缝单细线文件卡片；顶栏可一键切换至 **Google 原生（Material 3 Expressive）**。
  - **Windows 75–98 寸红外触控大屏专项优化**：全部主按钮 ≥ 52–60px 触控热区、防长按误选文字、高频操作集中在屏幕中下易达区、默认隐藏演示模拟器实现 1440×900 / 1080p 单屏零滚屏。
  - **防社死 & 防隔壁误发**：内置 **BLE RSSI 距离围栏**（4 档阈值过滤隔壁会议室手机）；确认接收前严格禁止预览原图。
  - **收到即演示 & 散会阅后即焚**：一键全屏打开 PPT / PDF / 图片 / 视频、反向发回手机、收起为角落悬浮按钮，以及一键粉碎临时会话目录与 30/60/120 分钟无人自动清理。

---

## 获取 Windows 安装包（`.exe`）

### 方式 1：从 GitHub Releases / Actions 自动构建下载（推荐，免装开发环境）

上传本仓库至 GitHub 后，内置流水线会自动在 `windows-latest` 上编译并打包可直接双击安装的 **`MeepSend_0.1.0_x64-setup.exe`**（内置中英文向导、硬件体检脚本、引擎拉取脚本与许可证文件）：

1. **推送到 `main` 分支后**：打开仓库 **Actions → CI & Windows Installer Build**，在构建产物（Artifacts）中直接下载 `MeepSend-Windows-x64-Installer`；
2. **发布正式版本**：推送标签（例如 `git tag v0.1.0 && git push origin v0.1.0`）或在 Actions 中手动触发 **Release Windows Installer (.exe)**，自动生成带 `.exe` 安装包、`SHA256SUMS.txt` 与 `MeepSend使用说明.docx` 的 GitHub Release。

### 方式 2：在 Windows 电脑本地一键打包 `.exe`

需要 Windows 10/11 x64、Node.js 22+、Rust 工具链及 Visual Studio 2022 C++ Build Tools：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-windows-installer.ps1
# 产物输出至 .\dist\MeepSend_0.1.0_x64-setup.exe 与 .\dist\SHA256SUMS.txt
```

---

## 快速部署与使用

### Step 0：先给会议室大屏做 10 秒只读硬件体检

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\check-board-hardware.ps1
```

自动检测 Windows 版本、内置无线网卡 PCI ID 支持等级，以及 **BLE 外设广播（LE Peripheral Role）** 支持状态。

### Step 1：安装 MeepSend 并部署官方 `nekodrop` 底层引擎

- **联网大屏安装**：
  1. 双击运行 **`MeepSend_0.1.0_x64-setup.exe`** 完成安装；
  2. 运行安装目录中的 **`scripts\fetch-nekodrop-engine.ps1`**，自动从官方 GitHub Releases 拉取底层引擎并校验 SHA-256（建议首次部署前先创建 Windows 系统还原点）。
- **断网 / 不便访问 GitHub 的大屏（U 盘本地安装）**：
  - 在可联网电脑将 `MeepSend_*_x64-setup.exe`、`nekodrop-*-setup.exe`（或 `.zip`）及 Win10 离线 WebView2 安装包拷入 U 盘，插入大屏按 [**本地 U 盘离线安装指南**](docs/OFFLINE_USB_INSTALL.md) 逐步双击安装，或运行 U 盘内的 **`install-from-usb.ps1`** 一键全自动离线部署。

### 本地预览大屏前端模拟器（macOS / Windows / Linux 通用）

```bash
cd ui
npm ci
npm run dev
```

打开 `http://localhost:1420` 即可体验完整 Google Material 3 大屏界面与右侧双机并发让权/RSSI 围栏模拟器。

---

## 目录结构

```text
MeepSend/
├── assets/                       # Meep 衬线矢量与多尺寸图标 (STIX Two Text, SIL OFL 1.1)
├── crates/
│   └── meepsend-coordinator/     # 核心 Rust 库：单网卡让权状态机、RSSI 围栏、会议保险箱、管道协议
├── src-tauri/                    # Windows Tauri v2 桌面壳、命名管道桥接、引擎监督与 NSIS 打包配置
├── ui/                           # Google Material 3 Expressive 大屏前端 (React + TS + Vite)
├── scripts/
│   ├── check-board-hardware.ps1  # Step 0：会议室大屏只读硬件体检脚本
│   ├── fetch-nekodrop-engine.ps1 # 官方 nekodrop 底层引擎拉取与 SHA-256 校验脚本
│   ├── install-from-usb.ps1      # 断网大屏 U 盘离线一键安装脚本
│   └── build-windows-installer.ps1 # Windows 本地一键打包 NSIS .exe 安装包脚本
├── docs/
│   ├── ARCHITECTURE.md           # 单网卡离线直连架构详设
│   └── OFFLINE_USB_INSTALL.md    # 无网络 / 不便访问 GitHub 的 U 盘本地安装指南
├── .github/workflows/            # CI 测试 + Windows x64 .exe 自动构建与 Release 发布流水线
├── MeepSend使用说明.docx          # 二合一使用说明书（单页极简版 + 详细技术手册）
├── MeepSend本地U盘离线安装指南.docx # 可打印/拷盘离线阅读的 Word 版 U 盘安装指南
├── CHANGELOG.md · CONTRIBUTING.md · SECURITY.md · THIRD_PARTY_NOTICES.md · LICENSE
```

---

## 许可与安全

- **许可证**：**[GNU General Public License v2.0 (GPL-2.0-only)](LICENSE)**。
- **二进制与固件策略**：本仓库不提交任何上游 `.exe` 二进制或厂商 Wi-Fi 固件；详见 [SECURITY.md](SECURITY.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
