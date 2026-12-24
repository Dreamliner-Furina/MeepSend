<p align="center">
  <img src="assets/meepsend-icon.svg" width="112" alt="MeepSend Serif Icon">
</p>

<h1 align="center">MeepSend</h1>

<p align="center">
  <b>无需联网、手机零 App —— 面向 Windows 会议室大屏一体机的苹果 & 小米原生离线直传工具</b><br>
  Zero-internet, zero-app native file transfer between iPhone/Mac, Xiaomi/Android, and Windows meeting boards — over a single built-in Wi-Fi card.
</p>

<p align="center">
  <img alt="License: GPL-2.0-only" src="https://img.shields.io/badge/license-GPL--2.0--only-0d9488?style=flat&labelColor=0f172a">
  <img alt="Platform: Windows 10/11 x64" src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-3b82f6?style=flat&labelColor=0f172a">
  <img alt="Protocols: AirDrop + MTA v1" src="https://img.shields.io/badge/offline%20P2P-AirDrop%20%2B%20Xiaomi%20MTA%20v1-f59e0b?style=flat&labelColor=0f172a">
</p>

---

> **为什么叫 MeepSend？**  
> **Mi**（小米）+ **Apple**（苹果）= **Meep** —— 同时也是丘鹬（American Woodcock）标志性的魔性叫声 *"Meep!"*。文件一到，轻轻 *"Meep!"* 一声，PPT 直接全屏上墙。

> **上游致谢与合规声明**  
> MeepSend 的底层离线无线电、AWDL 及互传联盟协议引擎以独立进程解耦方式复用开源项目 [zheznanohana/nekodrop](https://github.com/zheznanohana/nekodrop)（GPL-2.0-only）。本项目与 Apple、小米、Microsoft 或 `nekodrop` 官方团队无隶属关系；详细上游版权与许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 核心特性

- **真正免联网、手机零 App（单内置网卡方案）**
  - **苹果设备（iPhone / iPad / Mac）**：原生系统「隔空投送（AirDrop / AWDL）」直连，无需连会议室 Wi-Fi、无需登录 Apple ID。
  - **小米 / Redmi（及 vivo / 荣耀 / 魅族 / OPPO）**：原生系统「小米互传 / 互传联盟（MTA v1）」通过 **BLE 发现 + Wi-Fi Direct 临时热点直连**，无需登录小米账号、无需路由器。
  - **单网卡智能让权调度器（`meepsend-coordinator`）**：针对只有一块内置无线网卡的大屏主机，自动在 Windows 原厂驱动（MTA v1 Wi-Fi Direct）与 `nekodrop` 用户态驱动（AirDrop AWDL）之间按需互斥排队与快速还卡（默认传完 5 秒释放），彻底解决单卡冲突。
- **专为 75–98 寸会议室大屏打造的触控体验**
  - **悬浮球 + 3 米清晰可视大屏面板**：大字号、大触控热区，远距离清晰识别当前会议室名称。
  - **防社死 & 防隔壁误发**：
    - **BLE RSSI 距离围栏**：可调信号阈值（如 `-65 dBm`），自动过滤隔壁会议室或走廊的手机广播。
    - **来件安全确认窗**：确认接收前禁止全屏裸露显示敏感图片，必须由发言人点击大屏确认。
  - **收到即演示 & 会议文件栏**：收到 PPT / PDF / Word / 图片 / 视频后一键全屏打开；侧边集中展示本次会议所有发言人传上来的文件，一键切换。
  - **散会「一键阅后即焚」**：会议结束一键粉碎临时接收目录、清空传输记录并支持无人操作定时自动清理，杜绝下一场会议看到机密文件。

---

## 目录结构

```text
MeepSend/
├── assets/                       # Meep 衬线矢量与多尺寸图标 (STIX Two Text, SIL OFL 1.1)
├── crates/
│   └── meepsend-coordinator/     # 核心 Rust 库：单网卡双协议让权状态机、RSSI 围栏、会话保险箱、引擎桥接协议
├── src-tauri/                    # Windows 会议室大屏桌面壳（Tauri v2 + IPC 桥接）
├── ui/                           # 会议室大屏触控前端（React + TypeScript + Vite，内置交互模拟器）
├── scripts/
│   ├── check-board-hardware.ps1  # Step 0：会议室大屏一键只读硬件体检（网卡 PCI ID + BLE 外设广播）
│   └── fetch-nekodrop-engine.ps1 # 从 nekodrop 官方 Releases 拉取底层引擎并校验 SHA-256
├── docs/
│   └── ARCHITECTURE.md           # 单网卡离线直连架构与协议调度详设
├── THIRD_PARTY_NOTICES.md        # 第三方与上游开源许可声明
└── LICENSE                       # GNU General Public License v2.0 (GPL-2.0-only)
```

---

## 快速开始

### Step 0：先给你的会议室大屏做 10 秒只读硬件体检（强烈推荐）

在你的 Windows 会议室大屏一体机上运行（纯只读查询，不修改任何驱动或系统配置）：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\check-board-hardware.ps1
```

脚本会自动检测并输出：
1. **内置无线网卡 PCI ID** 及在 `nekodrop` 中的支持等级（Diamond / Platinum / Gold / Silver / Unsupported）；
2. **蓝牙适配器型号与 BLE 外设广播（LE Peripheral Role）支持状态**（苹果和小米离线唤醒均依赖此项）；
3. **当前联网方式**（有线网 / Wi-Fi / 纯离线）及针对单卡方案的部署建议。

### Step 1：本地预览会议室大屏 UI & 单网卡调度模拟器（macOS / Windows / Linux 通用）

```bash
cd ui
npm install
npm run dev
```

打开浏览器即可体验完整的会议室大屏界面，右侧提供**模拟控制条**：可一键模拟 iPhone AirDrop 来件、小米 MTA v1 来件、隔壁会议室弱信号被 RSSI 围栏拦截、单网卡自动让权切换过程、收到文件一键演示与散会阅后即焚。

### Step 2：在 Windows 上拉取底层引擎并运行完整版本

```powershell
# 1. 合规拉取 nekodrop 官方引擎与 licenses/（不向仓库提交任何二进制/固件）
.\scripts\fetch-nekodrop-engine.ps1

# 2. 启动完整 Tauri Windows 桌面端（需要 Rust 工具链与 Windows 10/11 WebView2）
cd ui && npm install && npm run build
cd ..\src-tauri && cargo tauri dev
```

---

## 许可与免责声明

- **许可证**：本项目基于 **[GNU General Public License v2.0 (GPL-2.0-only)](LICENSE)** 开源。
- **固件与二进制策略**：本仓库不提交任何厂商 Wi-Fi 固件二进制或上游闭源组件；所有固件与引擎均在用户本机按需从官方源拉取并校验哈希。
- **使用风险提示**：在 Windows 上启用 AirDrop 离线接收时，底层 `nekodrop` 服务会临时通过 UMDF 寄存器代理接管内置无线网卡；建议首次在生产会议室大屏部署前先创建 Windows 系统还原点。
