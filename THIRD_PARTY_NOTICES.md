# Third-Party Notices & Upstream Attribution / 第三方许可与上游致谢

MeepSend is licensed under the **GNU General Public License v2.0 only (`GPL-2.0-only`)**.  
See [LICENSE](LICENSE) for the full license text.

MeepSend builds upon the open-source wireless interoperability ecosystem created by the following upstream projects. All original copyrights and licenses remain the property of their respective authors.

---

## 1. Core Upstream Engine (Out-of-Process Integration)

| Project | License | Role in MeepSend |
| :--- | :--- | :--- |
| [zheznanohana/nekodrop](https://github.com/zheznanohana/nekodrop) | GPL-2.0-only | Provides the Windows user-mode Wi-Fi radio service (`NekoDropService`), AirDrop AWDL engine (`nekodrop-airdrop`), and Mutual Transfer Alliance v1 engine (`nekodrop-mtav1`) invoked over IPC (`\\.\pipe\nekodrop` and JSON-Lines). |

## 2. Typography & Visual Assets

| Asset | License | Usage |
| :--- | :--- | :--- |
| **Noto Sans SC (思源黑体可变字体 · `@fontsource-variable/noto-sans-sc`)** | SIL Open Font License 1.1 (OFL-1.1) | Unified open-source UI typography bundled cleanly offline across all screens, titles, buttons, controls, and dialogs. |
| **STIX Two Text** (STI Pub Companies / Tiro Typeworks) | SIL Open Font License 1.1 (OFL-1.1) | Vector glyph outlines for the `Meep` serif wordmark app icon (`assets/meepsend-icon.svg`, `assets/meepsend-icon.png`, `src-tauri/icons/*`). Free for open-source and commercial distribution with no trademark/copyright restrictions. |

## 3. Transitive Upstream Open-Source Projects (via `nekodrop`)

When MeepSend's helper script (`scripts/fetch-nekodrop-engine.ps1`) downloads an official `nekodrop` release bundle, the following upstream components and their corresponding license texts are preserved in `runtime/licenses/`:

- **ForbiddenItlwm / itlwm** — GPL-2.0 (Intel user-mode radio porting foundation)
- **winawdl & devourer** (`raph559/winawdl`, `raph559/devourer`) — MIT / GPL-2.0 (UMDF register proxy, user-mode DMA, Realtek radio)
- **OWL (`seemoo-lab/owl`)** — GPL-3.0 (separate `awdld.exe` process communicating over pipe/SHM)
- **ZenShare / CatShare** — MIT (MTA v1 BLE discovery, GATT, and Wi-Fi Direct protocol parsing)
- **Wintun** — Wintun License (virtual IPv6 interface `awdl0`)
- **Linux Firmware (`iwlwifi` / `mt76` / `rtw89`)** — Vendor redistributable firmware licenses (never committed to this repository; fetched on demand on the user's machine with SHA-256 verification)

## 3. Compliance Notes for Distributors

1. Any modified distribution of MeepSend must remain under `GPL-2.0-only` and provide corresponding source code and build instructions.
2. Do **not** commit vendor Wi-Fi firmware binaries into Git repositories.
3. Do **not** statically link `GPL-3.0` or pure `Apache-2.0` crates into `GPL-2.0-only` Rust binaries without an explicit compatible linking exception.
4. Keep this notice and `LICENSE` intact in all source and binary distributions.
