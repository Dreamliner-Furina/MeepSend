// SPDX-License-Identifier: GPL-2.0-only
//! Core single-NIC coordination logic for MeepSend meeting-room boards.
//!
//! Coordinates two offline zero-router protocols over a single built-in Windows Wi-Fi adapter:
//! - Apple AirDrop (AWDL via `NekoDropService` user-mode radio takeover)
//! - Xiaomi / Mutual Transfer Alliance v1 (BLE + Windows native Wi-Fi Direct / STA)

pub mod pipe_protocol;
pub mod rssi;
pub mod state_machine;
pub mod types;
pub mod vault;

pub use pipe_protocol::{EngineEvent, NekoDropPipeCommand};
pub use rssi::{RssiDecision, RssiFence, RssiPreset};
pub use state_machine::{CoordinatorAction, CoordinatorSnapshot, NicPhase, SingleNicCoordinator};
pub use types::{
    BoardFile, Direction, FileCategory, Protocol, TransferRequest, TransferStatus,
};
pub use vault::{PurgeSummary, SessionVault};
