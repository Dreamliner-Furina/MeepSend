# MeepSend 本地 U 盘离线安装指南（无网络 / 无法访问 GitHub 专用）

> **适用对象**：处于公司内网隔离、完全断网、或访问 GitHub 缓慢/受限的 Windows 会议室大屏一体机（希沃、MAXHUB、华为 IdeaHub Windows OPS、创维会议平板等）。  
> **核心思路**：先在一台**能正常上网的电脑**把所需安装包一次性下载到 **U 盘**，再把 U 盘插到会议室大屏上，**全程无需联网**即可在 5 分钟内完成安装并投入使用。

---

## 一、安装前准备：认识 U 盘里需要带哪几个文件

为了让会议室大屏在**彻底断网**的情况下同时支持 **苹果 AirDrop** 与 **小米/安卓互传**，建议在 U 盘根目录新建一个文件夹 `MeepSend-USB`，放入以下文件：

| 序号 | 文件名（示例） | 是否必需 | 作用说明 | 获取来源（联网电脑下载） |
| :--- | :--- | :---: | :--- | :--- |
| **1** | `MeepSend_0.1.0_x64-setup.exe` | **必需** | MeepSend 大屏主程序安装包 | MeepSend 的 GitHub Releases（或本地运行 `scripts\build-windows-installer.ps1` 编译生成） |
| **2** | `nekodrop-x.y.z-setup.exe`（推荐）<br>或 `nekodrop-x.y.z-win-x64.zip` | **必需** | 上游开源底层无线电引擎，负责免网 AirDrop (AWDL) 与小米互传 (MTA v1) | 官方上游发布页：<br>`https://github.com/zheznanohana/nekodrop/releases` |
| **3** | `MicrosoftEdgeWebView2RuntimeInstallerX64.exe` | **Win10 强烈建议**<br>（Win11 可不带） | 微软官方桌面渲染运行库（Evergreen 离线独立版）。Windows 11 已自带；老版本断网 Windows 10 缺少它会导致安装卡住或打不开界面 | 微软官网搜索 **WebView2 Evergreen Standalone Installer (x64)** 下载 |
| **4** | `install-from-usb.ps1` | 可选（推荐） | 本项目自带的 U 盘一键离线安装脚本 | 本仓库 `scripts\install-from-usb.ps1` |
| **5** | `check-board-hardware.ps1` | 可选（推荐） | 只读硬件体检脚本，提前确认大屏网卡和蓝牙是否达标 | 本仓库 `scripts\check-board-hardware.ps1` |

> **为什么推荐下载 `nekodrop-x.y.z-setup.exe` 而不是 `.zip`？**  
> `-setup.exe` 会自动在 Windows 里注册好 `NekoDropService` 系统服务（用于单网卡按需切换驱动），装完直接可用；`.zip` 免安装版仅包含 `nekodrop-engine.exe` 文件，如果你只需要免装解压，也完全支持，下文会给出精确放置路径。

### 推荐的 U 盘目录结构（拷贝完成后核对）

```text
E:\MeepSend-USB\
├── MeepSend_0.1.0_x64-setup.exe
├── nekodrop-3.x.x-setup.exe
├── MicrosoftEdgeWebView2RuntimeInstallerX64.exe   (Windows 10 断网机必备)
├── install-from-usb.ps1                           (可选：一键自动安装)
├── check-board-hardware.ps1                       (可选：硬件体检)
└── MeepSend使用说明.docx                           (可选：6页合订双面打印随身手册)
```

> **提示**：如果你手头有多台会议室大屏需要部署，**制作好这一个 U 盘就能直接轮流插遍全公司所有会议室**，无需重复下载。

---

## 二、在会议室大屏上安装（两种方式任选其一）

把 U 盘插到会议室大屏的 USB 接口（通常在屏幕侧面或底部的 OPS 电脑模块上），打开「此电脑」进入 U 盘的 `MeepSend-USB` 文件夹。

> **安全好习惯（建议 10 秒完成）**：首次在会议室公用一体机上安装底层无线驱动前，建议在 Windows 搜索栏输入「**创建还原点**」→ 点击「创建」输入 `MeepSend安装前`，为系统留一个随时可回退的保险。

---

### 方式 A：小白纯手动双击安装（最直观，不用敲任何命令）

按下面 **5 个步骤** 依次双击即可，全程断网无障碍：

#### 步骤 1：核对系统版本与硬件开关
1. 确认大屏系统是 **Windows 10（2004 及以上 64 位）或 Windows 11 64 位**。
2. 点击桌面右下角通知栏，确认 **「Wi-Fi」开关** 和 **「蓝牙」开关** 均已点亮（**不需要连接任何 Wi-Fi 热点**，只要开关是开着的即可）。

#### 步骤 2：安装 WebView2 离线运行库（仅断网 Windows 10 需要，Windows 11 跳过）
1. 在 U 盘中右键点击 `MicrosoftEdgeWebView2RuntimeInstallerX64.exe` → 选择 **「以管理员身份运行」**。
2. 等待约 15–30 秒，进度条自动消失即表示安装成功（如果提示已安装更高版本，直接点确定跳过即可）。

#### 步骤 3：安装 MeepSend 主程序
1. 双击 U 盘中的 `MeepSend_0.1.0_x64-setup.exe`。
2. 如果 Windows 弹出蓝色 **「Windows 已保护你的电脑（SmartScreen）」** 提示：
   - 点击文字链接 **「更多信息」** → 点击下方出现的 **「仍要运行」** 按钮（因开源个人项目未购买商业代码签名证书，属于正常现象）。
3. 如果弹出用户账户控制（UAC）弹窗，点击 **「是」**。
4. 在安装向导中一路点击 **「下一步」→「安装」→「完成」**（默认安装在 `C:\Program Files\MeepSend\`，建议保持默认路径）。

#### 步骤 4：安装离线底层无线电引擎（二选一）

- **情况 4-A：U 盘里带的是 `nekodrop-x.y.z-setup.exe`（强烈推荐）**
  1. 双击 `nekodrop-x.y.z-setup.exe`，同样如遇 SmartScreen 提示点「更多信息 → 仍要运行」，UAC 弹窗点「是」。
  2. 按向导提示完成安装（默认会安装到 `C:\Program Files\nekodrop\` 并注册 `NekoDropService` 服务）。
  3. 安装完成后，**不需要长期打开 nekodrop 自己的旧界面**，直接交给 MeepSend 统一接管即可（MeepSend 启动后会自动将其锁定为单网卡最稳的 **按需模式 On-Demand + 传输完毕自动归还网卡**）。

- **情况 4-B：U 盘里带的是 `nekodrop-x.y.z-win-x64.zip`（免安装压缩包）**
  1. 在大屏上按快捷键 `Win + R`，输入以下路径并回车打开目录（如提示不存在，可在 `%LOCALAPPDATA%` 下依次新建文件夹）：
     ```text
     %LOCALAPPDATA%\MeepSend\runtime\nekodrop
     ```
     *(也可以直接解压到 `C:\Program Files\MeepSend\runtime\nekodrop\`)*
  2. 将压缩包内所有文件完整解压进去，确保能看到 `nekodrop-engine.exe` 以及 `licenses\` 文件夹（请勿删除 `licenses\`，以遵循 GPL-2.0 开源许可）。

> **MeepSend 自动识别引擎的 4 个本地路径**（放到任意一个即可自动生效）：
> 1. `C:\Program Files\MeepSend\runtime\nekodrop\nekodrop-engine.exe`
> 2. `C:\Program Files\MeepSend\nekodrop-engine.exe`
> 3. `C:\Program Files\nekodrop\nekodrop-engine.exe`
> 4. `%LOCALAPPDATA%\MeepSend\runtime\nekodrop\nekodrop-engine.exe`

#### 步骤 5：首次打开 MeepSend 并完成 30 秒初始化配置
1. 双击桌面上的 **MeepSend** 图标启动软件。
2. 点击右上角 **「设置」** 按钮：
   - **会议室大屏名称**：改成好认的名字（如 `3楼 · 创新大会议室`），参会者手机搜索时直接显示这个名字。
   - **BLE 距离围栏**：小会议室选 `严防串房 (-58 dBm)`，普通会议室保持默认 `标准室 (-68 dBm)`，报告厅选 `大会堂 (-82 dBm)`。
   - **开机自启悬浮窗**：如需会议室大屏每天开机自动在角落待命，点亮此开关。
   - **单网卡连传热态保活**：默认 `15秒`（连续多份苹果文件传输时不用反复切驱动）。
   - **查看引擎状态**：在左下方「单网卡连传热态保活」卡片中确认显示 **`引擎就绪：...nekodrop-engine.exe`**。
3. 点击右下角 **「完成并返回大屏首页」**，拔出 U 盘即可！

---

### 方式 B：一键脚本自动安装（适合 IT 管理员批量给多台大屏装机）

1. 将 U 盘插到大屏，进入 `E:\MeepSend-USB\` 文件夹。
2. 在文件夹空白处按住 `Shift` 并右键（或点击地址栏输入 `powershell` 回车），右键以管理员身份打开 PowerShell，执行：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install-from-usb.ps1
   ```
3. 脚本会自动按顺序完成：
   - **[1/4]** 只读体检大屏的 Windows 版本、无线网卡芯片型号与蓝牙 BLE 外设广播能力；
   - **[2/4]** 检测系统是否缺少 WebView2，若缺少则自动静默安装 U 盘中的离线包；
   - **[3/4]** 拉起 `MeepSend_*_x64-setup.exe` 安装向导；
   - **[4/4]** 自动安装 `nekodrop-*-setup.exe` 或将 `.zip` 解压到 `%LOCALAPPDATA%\MeepSend\runtime\nekodrop\`，并在最后打印引擎就绪校验结果。

---

## 三、安装后 1 分钟实机验收清单

拔掉 U 盘前，建议用自己的手机现场测完这 **3 项**，确认万无一失：

1. **测苹果离线直传（AirDrop）**：
   - iPhone **断开所有 Wi-Fi 网络**（仅保持 Wi-Fi 开关与蓝牙开关打开）→ 选一张图或 PPT → 点「共享」→「隔空投送」→ 看到会议室名称并点击发送 → 大屏弹出隐私确认弹窗（不泄露缩略图）→ 点「接收并全屏演示」成功上屏。
2. **测小米/安卓离线直传（MTA v1）**：
   - 小米 / 红米 / vivo / OPPO / 荣耀手机同样**无需连网**，打开「小米互传 / 互传」开关 → 选一个 PDF 点发送 → 选择会议室大屏 → 大屏确认后全程静音，并在顶部弹出「接收成功」勾选动画卡。
3. **测跨生态发回与阅后即焚**：
   - 点击刚收到的文件右侧 **「跨端发回」**，测试把文件发回另一台手机；最后点击 **「结束会议 · 一键阅后即焚」** 确认临时文件清空。
4. **测音响音量预检**：
   - 点击顶栏 **「音响测试」**，上传任意本地 MP3/WAV 或使用「内置校准音」，调节 0%–100% 音量滑块与循环播放，确认会议室大屏扬声器工作正常。

---

## 四、断网安装与实机排查 FAQ（常见踩坑速查）

| 常见现象 | 原因 | 解决方法 |
| :--- | :--- | :--- |
| **双击安装包弹出蓝色拦截框「Windows 已保护你的电脑」** | 开源软件未购置昂贵的商业代码签名证书 | 点击蓝色提示中的 **「更多信息」** → 点击 **「仍要运行」** 即可。 |
| **断网 Windows 10 安装 MeepSend 卡在「正在下载 WebView2」** | 老版本 Windows 10 未预装 WebView2，在线引导器断网超时 | 先在 U 盘双击安装 `MicrosoftEdgeWebView2RuntimeInstallerX64.exe`（微软离线独立包），装完再装 MeepSend。 |
| **打开 MeepSend 提示「未检测到 nekodrop-engine.exe」** | 未安装上游引擎，或 `.zip` 解压时多套了一层子文件夹 | 检查 `nekodrop-engine.exe` 是否直接位于上述 4 个自动扫描路径之一（注意不要变成 `...\nekodrop\nekodrop-3.x.x\nekodrop-engine.exe` 多套一层目录）。 |
| **小米能搜到大屏，但 iPhone 隔空投送搜不到** | 1) 内置无线网卡不在 AWDL 支持列表；2) 蓝牙不支持 BLE 外设广播；3) 大屏金属背板遮挡蓝牙信号 | 运行 U 盘中的 `check-board-hardware.ps1` 查看结论：若提示蓝牙受限或信号弱，在大屏前置 USB 口加插一根 20 元的 **USB 蓝牙 5.0/5.3 适配器**；若提示无线网卡不支持，可插一根支持 WinUSB 的 **Realtek RTL8832CU USB 网卡**。 |
| **收到苹果文件后大屏原有 Wi-Fi 短暂中断 2–5 秒** | 单网卡接管物理规律：无线网卡瞬时切入 Apple AWDL 通道，传完自动还回 Windows | 属正常现象。如果大屏同时需要开视频会议（腾讯会议/钉钉），建议给大屏**插一根有线网线**负责上网，内置无线网卡专心负责手机离线快传，体验最佳。 |
| **某台联发科 MT7922 网卡反复切换后出现黄色叹号（Code 10）** | 上游已知个别 OEM 机型固件休眠恢复异常 | 在「设备管理器 → 网络适配器」中右键该网卡点「禁用设备」再「启用设备」，或重启一体机即可恢复；也可在设置页将「单网卡连传热态保活」调高到 `30秒` 减少频繁切卡。 |
| **360 / 腾讯电脑管家 / 杀毒软件提示拦截** | MeepSend 会拉起 `nekodrop-engine.exe` 独立进程操作网络驱动 | 将 `C:\Program Files\MeepSend\` 和 `C:\Program Files\nekodrop\` 加入信任白名单。 |
| **想彻底卸载并恢复原厂状态** | 不再使用 MeepSend | 1) 在「Windows 设置 → 应用」依次卸载 `MeepSend` 与 `nekodrop`；2) 删除 `%LOCALAPPDATA%\MeepSend\` 临时目录；3) 重启大屏即完全恢复原厂驱动。 |

---

## 五、开源合规提醒（多机拷盘分发时请保留）

- **MeepSend** 与底层引擎 **nekodrop** 均遵循 **GPL-2.0-only** 开源协议。
- 图标衬线字体 **STIX Two Text** 遵循 **SIL Open Font License 1.1** 免费商用许可。
- 当你把 U 盘拷贝给其他同事或部门安装时，请保持安装包完整，不要删除 `licenses\` 许可证文件夹与 `THIRD_PARTY_NOTICES.md`。
