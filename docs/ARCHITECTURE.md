# MeepSend 技术架构设计

本文档描述 **MeepSend** 在「**单内置无线网卡、零外接硬件、完全无需联网**」前提下，如何在 Windows 会议室大屏一体机上同时稳定支持 **Apple AirDrop（AWDL）** 与 **小米/安卓互传联盟（MTA v1 Wi-Fi Direct）**。

---

## 1. 系统全景架构

```mermaid
flowchart TB
    subgraph Phones["参会者手机 (无需联网 / 无需安装 App)"]
        iPhone["Apple 设备 (iPhone / iPad / Mac)"]
        Xiaomi["小米 / Redmi / vivo / 荣耀 / 魅族"]
    end

    subgraph Kiosk["MeepSend 大屏触控壳 (Tauri v2 + React)"]
        UI["会议室触控界面 (悬浮球 / 安全确认窗 / 会议文件栏 / 一键演示)"]
        Vault["SessionVault (独立会话目录 / 阅后即焚 / 定时清理)"]
    end

    subgraph Coord["meepsend-coordinator (Rust 单网卡调度核心)"]
        SM["SingleNicCoordinator 状态机 (On-Demand 智能互斥与自动让权)"]
        Fence["RssiFence (BLE RSSI 会议室距离围栏)"]
        Bridge["NekoDropBridge (命名管道 + JSON Lines 进程控制)"]
    end

    subgraph Engine["底层复用引擎 (独立进程 · 来自 nekodrop)"]
        AD["nekodrop-airdrop (AWDL + mDNS + HTTPS 8771)"]
        MTA["nekodrop-mtav1 (BLE 0x3331 + GATT 0x9955 + WFD/STA)"]
        SVC["NekoDropService (SYSTEM · 接管/归还网卡 · UMDF regproxy)"]
    end

    subgraph NIC["单块内置无线网卡 + 蓝牙"]
        WinDrv["Windows 原厂 WLAN 驱动 (平时默认持有 · 供 MTA v1 WFD/STA)"]
        UserRadio["用户态无线电 + awdld (苹果唤醒时瞬时接管 · 传完 5s 归还)"]
    end

    iPhone <-->|"BLE 0x004C + AWDL"| AD
    Xiaomi <-->|"BLE 0x3331 + Wi-Fi Direct"| MTA

    UI <--> Vault
    UI <--> SM
    SM --- Fence
    SM <--> Bridge
    Bridge <-->|"JSON Lines"| AD
    Bridge <-->|"JSON Lines"| MTA
    Bridge <-->|"\\\\.\\pipe\\nekodrop"| SVC

    AD <--> UserRadio
    MTA <--> WinDrv
    SVC -->|"接管 / 快速归还"| NIC
```

---

## 2. 核心难题：为什么必须设计 `SingleNicCoordinator`？

通过剖析 `nekodrop` 源码，我们明确了单网卡下两条离线协议的底层不对称性：

1. **Apple AirDrop**：必须由 `NekoDropService` 将无线网卡从 Windows 原厂驱动切换至 `winawdl_regproxy`（UMDF 用户态驱动）运行 AWDL。
2. **小米 MTA v1（互传联盟）**：
   - **小米手机 → 大屏**：手机开 `DIRECT-*` 热点，大屏调用 `wlanapi.dll` 连上热点拉取文件；
   - **大屏 → 小米手机**：大屏必须调用 Windows WinRT `WiFiDirectAdvertisementPublisher` 开启临时 SoftAP（GO），让小米手机连上来下载。
   - **结论**：只要需要覆盖“小米双向互传”，就必须依赖 **Windows 原厂 WLAN 驱动**；当网卡处于 `nekodrop` 的「同时模式（Concurrent）」时，Windows 原生 WLAN 接口消失，MTA v1 会直接因 `mtav1_concurrent` 失败。

### 状态机设计（`crates/meepsend-coordinator/src/state_machine.rs`）

MeepSend 的单网卡协调器采用 **「Windows 原厂常驻 + AirDrop 瞬时借卡 + 冲突无损排队」** 策略：

| 状态 | 网卡归属 | 响应苹果事件 | 响应小米事件 |
| :--- | :--- | :--- | :--- |
| `IdleWindowsOwned`（默认） | Windows 原厂驱动 | 立即切入 `AcquiringAirDrop`，发送 `wake` 接管网卡 | 立即切入 `ActiveMtaV1`，零延迟启动 WFD/STA |
| `ActiveMtaV1` | Windows 原厂驱动 | 将苹果请求入 `PendingQueue`，不打断当前小米传输 | 拒绝/排队第二个并发任务 |
| `AcquiringAirDrop` / `ActiveAirDrop` | `nekodrop` 用户态驱动 | 直接执行 AWDL 收发 | 将小米请求入 `PendingQueue`；AirDrop 完成后立即执行 `transfer-done` 释放网卡并自动续跑小米任务 |
| `ReleasingToWindows` | 归还过渡中（~2–5s） | 若无小米排队则可重新抢占 | 等待 `service_state.radio == "off"` 后自动启动 |

### 未来进阶方向（Phase 2：MAC 1 直连小米热点）

对于支持并发模式的 Intel（AX200/201/210/211）和 MediaTek（MT7922/7925）网卡：
- 在「小米手机 → 大屏」这一会议室 90% 高频方向上，理论上可让 `nekodrop` 用户态驱动的 **MAC 1 (`WifiStation`)** 直接连接小米手机的 `DIRECT-*` 热点，从而把苹果和小米接收方向的切换延迟降至 **0 秒**；
- 仅在「大屏 → 小米手机」发送方向触发一次短暂自动还卡即可。

---

## 3. 会议室大屏安全与隐私模型

1. **BLE 接收距离范围过滤（`crates/meepsend-coordinator/src/rssi.rs`）**
   - 会议室玻璃隔断常见隔壁误扫。协调器在接收层对 BLE 广播信号做 **5 点滑动窗口算术平均**（避免人员走动瞬间遮挡引起的误杀），在「大屏设置 → 接收距离范围」中直接以清晰距离展示 4 档范围：`1.5–3 米`（`-58 dBm`）、`3–6 米`（`-68 dBm`，默认）、`6–12 米`（`-82 dBm`）、`不限距离`（`-127 dBm`）。
2. **防社死确认机制 & 静音视觉反馈**
   - 收到图片/视频/文档请求时，**禁止在未点击「确认接收」前自动打开或渲染原始缩略图**；仅展示发送者设备名、协议徽标、文件名列表与总大小。
   - 收件完成后**全程静音不播放提示音**以免打断会议发言，仅通过顶部 SVG 勾选动画与新文件行呼吸高亮提示。
3. **会议保险箱与阅后即焚（`crates/meepsend-coordinator/src/vault.rs`）**
   - 所有接收文件写入带会话 ID 的独立隔离目录（`%LOCALAPPDATA%\MeepSend\sessions\<session-id>\`）；
   - 点击「结束会议 · 一键阅后即焚」或触发无人操作超时（默认 `60` 分钟，可在设置选 `30 / 60 / 120` 分钟）时，自动彻底清空全部临时会话文件与浏览器内存预览对象，并轮换全新会话目录。

---

## 4. 与 `nekodrop` 引擎的 IPC 对接协议

MeepSend 不复制、不静态链接 `nekodrop` 的 GPL 代码到前端，而是严格沿用其公开进程边界：
- **服务控制管道**：`\\.\pipe\nekodrop`（JSON 行协议，命令：`status`、`mode`、`wake`、`transfer-done`、`quick-release-ondemand`、`idle-seconds`、`stop`）；
- **协议子进程**：按需拉起 `nekodrop-engine.exe`（`airdrop` / `mtav1`），通过 `stdin`/`stdout` JSON Lines 收发发现设备、来件请求、传输进度与 `radio_yield` / `service_state` 控制消息。
