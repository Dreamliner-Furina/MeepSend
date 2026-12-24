// SPDX-License-Identifier: GPL-2.0-only
//! Single-NIC mutual-exclusion and auto-yield coordinator for Apple AirDrop (AWDL)
//! and Xiaomi / Android Mutual Transfer Alliance v1 (Wi-Fi Direct / STA).

use crate::rssi::{RssiDecision, RssiFence, RssiPreset};
use crate::types::{Protocol, TransferRequest};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

const MAX_PENDING_QUEUE: usize = 8;
const DEFAULT_QUICK_RELEASE_IDLE_SECS: u32 = 15;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NicPhase {
    /// Windows native WLAN driver owns the built-in Wi-Fi card (default meeting-room standby).
    /// Xiaomi MTA v1 is immediately ready with zero driver switch.
    IdleWindowsOwned,
    /// `NekoDropService` is taking over the Wi-Fi card into UMDF `regproxy` + AWDL.
    AcquiringAirDrop,
    /// Apple AirDrop transfer is active over user-mode AWDL.
    ActiveAirDrop,
    /// Xiaomi / Android MTA v1 transfer is active over Windows native Wi-Fi Direct / STA.
    ActiveMtaV1,
    /// `NekoDropService` is handing the Wi-Fi card back to Windows native driver.
    ReleasingToWindows,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "kebab-case")]
pub enum CoordinatorAction {
    /// Enforce On-Demand mode on `NekoDropService` so Windows keeps native WLAN between AirDrop bursts.
    EnsureOnDemandMode { quick_release: bool, idle_seconds: u32 },
    /// Tell `nekodrop-mtav1` to pause new WFD/STA attempts while AirDrop borrows the NIC.
    SetMtaRadioYield { on: bool },
    /// Ask `NekoDropService` (`\\.\pipe\nekodrop`) to take over the NIC for an AirDrop job.
    WakeAirDrop { transfer_id: String },
    /// Ask `NekoDropService` to promptly release the NIC back to Windows (`transfer-done`).
    ReleaseAirDropToWindows,
    /// Dispatch a transfer job to its protocol engine.
    StartTransfer { request: TransferRequest },
    /// Notify UI that a request was filtered by the meeting-room RSSI fence or DND mode.
    DroppedByPolicy {
        transfer_id: String,
        peer_name: String,
        reason: String,
    },
    /// Notify UI that a request is waiting in the single-NIC fairness queue.
    QueuedForNic {
        transfer_id: String,
        protocol: Protocol,
        position: usize,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoordinatorSnapshot {
    pub phase: NicPhase,
    pub active_transfer: Option<TransferRequest>,
    pub pending_queue: Vec<TransferRequest>,
    pub do_not_disturb: bool,
    pub rssi_preset: RssiPreset,
    pub rssi_threshold_dbm: i16,
    pub blocked_by_rssi: u64,
    pub windows_owns_wifi: bool,
}

#[derive(Debug, Clone)]
pub struct SingleNicCoordinator {
    phase: NicPhase,
    active: Option<TransferRequest>,
    pending: VecDeque<TransferRequest>,
    do_not_disturb: bool,
    rssi_fence: RssiFence,
    windows_owns_wifi: bool,
}

impl Default for SingleNicCoordinator {
    fn default() -> Self {
        Self::new(RssiPreset::StandardRoom)
    }
}

impl SingleNicCoordinator {
    pub fn new(rssi_preset: RssiPreset) -> Self {
        Self {
            phase: NicPhase::IdleWindowsOwned,
            active: None,
            pending: VecDeque::new(),
            do_not_disturb: false,
            rssi_fence: RssiFence::new(rssi_preset),
            windows_owns_wifi: true,
        }
    }

    pub fn snapshot(&self) -> CoordinatorSnapshot {
        CoordinatorSnapshot {
            phase: self.phase,
            active_transfer: self.active.clone(),
            pending_queue: self.pending.iter().cloned().collect(),
            do_not_disturb: self.do_not_disturb,
            rssi_preset: self.rssi_fence.preset(),
            rssi_threshold_dbm: self.rssi_fence.threshold_dbm(),
            blocked_by_rssi: self.rssi_fence.blocked_count(),
            windows_owns_wifi: self.windows_owns_wifi,
        }
    }

    pub fn set_do_not_disturb(&mut self, enabled: bool) {
        self.do_not_disturb = enabled;
    }

    pub fn set_rssi_preset(&mut self, preset: RssiPreset) {
        self.rssi_fence.set_preset(preset);
    }

    pub fn evaluate_ble_sighting(&mut self, peer_id: &str, rssi_dbm: Option<i16>) -> RssiDecision {
        self.rssi_fence.evaluate(peer_id, rssi_dbm)
    }

    /// Handles `service_state` updates coming from `NekoDropService` (`\\.\pipe\nekodrop`).
    /// Auto-remediates accidental `concurrent` mode back to `on-demand` so Xiaomi MTA v1 never breaks.
    pub fn on_service_state(
        &mut self,
        effective_mode: &str,
        radio_state: &str,
        mode_changing: bool,
    ) -> Vec<CoordinatorAction> {
        let mut actions = Vec::new();
        self.windows_owns_wifi = radio_state == "off" && !mode_changing;

        if effective_mode == "concurrent" && !mode_changing {
            actions.push(CoordinatorAction::EnsureOnDemandMode {
                quick_release: true,
                idle_seconds: DEFAULT_QUICK_RELEASE_IDLE_SECS,
            });
            return actions;
        }

        match self.phase {
            NicPhase::AcquiringAirDrop if radio_state == "on" && !mode_changing => {
                self.phase = NicPhase::ActiveAirDrop;
                if let Some(req) = self.active.clone() {
                    actions.push(CoordinatorAction::StartTransfer { request: req });
                }
            }
            NicPhase::ReleasingToWindows if self.windows_owns_wifi => {
                self.phase = NicPhase::IdleWindowsOwned;
                actions.push(CoordinatorAction::SetMtaRadioYield { on: false });
                actions.extend(self.dispatch_next_pending());
            }
            _ => {}
        }

        actions
    }

    /// Submits an approved (or outbound) transfer request into the single-NIC scheduler.
    pub fn submit_transfer(&mut self, request: TransferRequest) -> Vec<CoordinatorAction> {
        if self.do_not_disturb && request.direction == crate::types::Direction::Inbound {
            return vec![CoordinatorAction::DroppedByPolicy {
                transfer_id: request.id,
                peer_name: request.peer_name,
                reason: "do_not_disturb".to_owned(),
            }];
        }

        if request.direction == crate::types::Direction::Inbound {
            let rssi = self.rssi_fence.evaluate(&request.peer_id, request.rssi_dbm);
            if !rssi.allowed {
                return vec![CoordinatorAction::DroppedByPolicy {
                    transfer_id: request.id,
                    peer_name: request.peer_name,
                    reason: format!(
                        "rssi_filtered ({:?} dBm < {} dBm)",
                        rssi.smoothed_dbm, rssi.threshold_dbm
                    ),
                }];
            }
        }

        if self.phase == NicPhase::IdleWindowsOwned && self.active.is_none() {
            return self.activate_request(request);
        }

        if self.pending.len() >= MAX_PENDING_QUEUE {
            return vec![CoordinatorAction::DroppedByPolicy {
                transfer_id: request.id,
                peer_name: request.peer_name,
                reason: "queue_full".to_owned(),
            }];
        }

        if self.pending.iter().any(|r| r.id == request.id) {
            return Vec::new();
        }

        self.pending.push_back(request.clone());
        vec![CoordinatorAction::QueuedForNic {
            transfer_id: request.id,
            protocol: request.protocol,
            position: self.pending.len(),
        }]
    }

    /// Marks the currently active transfer as finished (completed, rejected, or failed)
    /// and immediately triggers NIC release or next-job dispatch.
    pub fn on_transfer_finished(&mut self, transfer_id: &str) -> Vec<CoordinatorAction> {
        let matches_active = self
            .active
            .as_ref()
            .is_some_and(|req| req.id == transfer_id);
        if !matches_active {
            self.pending.retain(|req| req.id != transfer_id);
            return Vec::new();
        }

        let finished = self.active.take().unwrap();
        match finished.protocol {
            Protocol::XiaomiMtaV1 => {
                self.phase = NicPhase::IdleWindowsOwned;
                self.dispatch_next_pending()
            }
            Protocol::AirDrop => {
                // If another AirDrop job is already next in line, reuse the active AWDL radio immediately!
                if matches!(
                    self.pending.front().map(|r| r.protocol),
                    Some(Protocol::AirDrop)
                ) {
                    if let Some(next_airdrop) = self.pending.pop_front() {
                        self.phase = NicPhase::ActiveAirDrop;
                        self.active = Some(next_airdrop.clone());
                        return vec![CoordinatorAction::StartTransfer {
                            request: next_airdrop,
                        }];
                    }
                }

                // Otherwise release immediately back to Windows so Xiaomi MTA v1 & normal Wi-Fi resume.
                self.phase = NicPhase::ReleasingToWindows;
                vec![CoordinatorAction::ReleaseAirDropToWindows]
            }
        }
    }

    fn activate_request(&mut self, request: TransferRequest) -> Vec<CoordinatorAction> {
        match request.protocol {
            Protocol::XiaomiMtaV1 => {
                self.phase = NicPhase::ActiveMtaV1;
                self.active = Some(request.clone());
                vec![CoordinatorAction::StartTransfer { request }]
            }
            Protocol::AirDrop => {
                self.phase = NicPhase::AcquiringAirDrop;
                self.windows_owns_wifi = false;
                let id = request.id.clone();
                self.active = Some(request);
                vec![
                    CoordinatorAction::SetMtaRadioYield { on: true },
                    CoordinatorAction::WakeAirDrop { transfer_id: id },
                ]
            }
        }
    }

    fn dispatch_next_pending(&mut self) -> Vec<CoordinatorAction> {
        if let Some(next) = self.pending.pop_front() {
            self.activate_request(next)
        } else {
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::Direction;

    fn sample_req(id: &str, protocol: Protocol, rssi: Option<i16>) -> TransferRequest {
        TransferRequest {
            id: id.to_owned(),
            protocol,
            direction: Direction::Inbound,
            peer_id: format!("peer-{id}"),
            peer_name: format!("Phone-{id}"),
            peer_brand: match protocol {
                Protocol::AirDrop => "Apple".to_owned(),
                Protocol::XiaomiMtaV1 => "Xiaomi".to_owned(),
            },
            rssi_dbm: rssi,
            file_names: vec!["Q4-Roadmap.pptx".to_owned()],
            total_bytes: 18_400_000,
            created_at_ms: 1_700_000_000_000,
        }
    }

    #[test]
    fn xiaomi_runs_immediately_then_queued_airdrop_acquires_nic() {
        let mut coord = SingleNicCoordinator::default();

        // 1. Xiaomi arrives while Windows owns NIC -> immediate start.
        let a1 = coord.submit_transfer(sample_req("mi-1", Protocol::XiaomiMtaV1, Some(-54)));
        assert!(matches!(a1.as_slice(), [CoordinatorAction::StartTransfer { .. }]));
        assert_eq!(coord.snapshot().phase, NicPhase::ActiveMtaV1);

        // 2. iPhone arrives while Xiaomi is transferring -> queued cleanly, zero interruption.
        let a2 = coord.submit_transfer(sample_req("ap-1", Protocol::AirDrop, Some(-50)));
        assert!(matches!(
            a2.as_slice(),
            [CoordinatorAction::QueuedForNic { position: 1, .. }]
        ));

        // 3. Xiaomi finishes -> coordinator automatically yields MTA and wakes AirDrop.
        let a3 = coord.on_transfer_finished("mi-1");
        assert_eq!(coord.snapshot().phase, NicPhase::AcquiringAirDrop);
        assert!(matches!(
            a3.as_slice(),
            [
                CoordinatorAction::SetMtaRadioYield { on: true },
                CoordinatorAction::WakeAirDrop { .. }
            ]
        ));

        // 4. Service confirms radio is up -> AirDrop starts.
        let a4 = coord.on_service_state("on-demand", "on", false);
        assert_eq!(coord.snapshot().phase, NicPhase::ActiveAirDrop);
        assert!(matches!(a4.as_slice(), [CoordinatorAction::StartTransfer { .. }]));
    }

    #[test]
    fn airdrop_releases_nic_then_auto_resumes_queued_xiaomi() {
        let mut coord = SingleNicCoordinator::default();

        let _ = coord.submit_transfer(sample_req("ap-1", Protocol::AirDrop, Some(-52)));
        let _ = coord.on_service_state("on-demand", "on", false);
        assert_eq!(coord.snapshot().phase, NicPhase::ActiveAirDrop);

        // Xiaomi queues behind active AirDrop.
        let q = coord.submit_transfer(sample_req("mi-2", Protocol::XiaomiMtaV1, Some(-58)));
        assert!(matches!(q.as_slice(), [CoordinatorAction::QueuedForNic { .. }]));

        // AirDrop finishes -> requests prompt release to Windows.
        let rel = coord.on_transfer_finished("ap-1");
        assert_eq!(coord.snapshot().phase, NicPhase::ReleasingToWindows);
        assert_eq!(rel, vec![CoordinatorAction::ReleaseAirDropToWindows]);

        // Service reports Windows owns Wi-Fi again -> un-yields MTA and starts queued Xiaomi job.
        let resumed = coord.on_service_state("on-demand", "off", false);
        assert_eq!(coord.snapshot().phase, NicPhase::ActiveMtaV1);
        assert!(matches!(
            resumed.as_slice(),
            [
                CoordinatorAction::SetMtaRadioYield { on: false },
                CoordinatorAction::StartTransfer { .. }
            ]
        ));
    }

    #[test]
    fn consecutive_airdrop_reuses_hot_awdl_radio_without_handback() {
        let mut coord = SingleNicCoordinator::default();
        let _ = coord.submit_transfer(sample_req("ap-1", Protocol::AirDrop, Some(-50)));
        let _ = coord.on_service_state("on-demand", "on", false);
        let _ = coord.submit_transfer(sample_req("ap-2", Protocol::AirDrop, Some(-51)));

        let next = coord.on_transfer_finished("ap-1");
        assert_eq!(coord.snapshot().phase, NicPhase::ActiveAirDrop);
        assert!(matches!(next.as_slice(), [CoordinatorAction::StartTransfer { .. }]));
    }

    #[test]
    fn concurrent_mode_triggers_auto_remediation() {
        let mut coord = SingleNicCoordinator::default();
        let actions = coord.on_service_state("concurrent", "on", false);
        assert_eq!(
            actions,
            vec![CoordinatorAction::EnsureOnDemandMode {
                quick_release: true,
                idle_seconds: DEFAULT_QUICK_RELEASE_IDLE_SECS,
            }]
        );
    }

    #[test]
    fn adjacent_room_rssi_is_filtered() {
        let mut coord = SingleNicCoordinator::new(RssiPreset::StrictRoom);
        let actions = coord.submit_transfer(sample_req("far-1", Protocol::AirDrop, Some(-75)));
        assert!(matches!(
            actions.as_slice(),
            [CoordinatorAction::DroppedByPolicy { .. }]
        ));
        assert_eq!(coord.snapshot().phase, NicPhase::IdleWindowsOwned);
        assert_eq!(coord.snapshot().blocked_by_rssi, 1);
    }
}
