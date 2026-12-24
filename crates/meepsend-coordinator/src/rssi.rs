// SPDX-License-Identifier: GPL-2.0-only
//! BLE RSSI proximity fence to prevent adjacent meeting rooms or hallway passers-by
//! from triggering wake-ups or spamming the meeting board.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};

const MAX_SAMPLES_PER_PEER: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RssiPreset {
    /// Strict (~1.5–3m): ideal for small glass-walled huddle rooms.
    StrictRoom,
    /// Standard (~3–6m): default for normal meeting rooms.
    StandardRoom,
    /// Open hall (~6–12m): auditoriums or large conference halls.
    OpenHall,
    /// Disabled: accept any reachable BLE signal.
    Disabled,
}

impl RssiPreset {
    pub fn threshold_dbm(self) -> i16 {
        match self {
            RssiPreset::StrictRoom => -58,
            RssiPreset::StandardRoom => -68,
            RssiPreset::OpenHall => -82,
            RssiPreset::Disabled => -127,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RssiDecision {
    pub allowed: bool,
    pub smoothed_dbm: Option<i16>,
    pub threshold_dbm: i16,
}

#[derive(Debug, Clone)]
pub struct RssiFence {
    preset: RssiPreset,
    custom_threshold: Option<i16>,
    history: HashMap<String, VecDeque<i16>>,
    blocked_count: u64,
}

impl Default for RssiFence {
    fn default() -> Self {
        Self::new(RssiPreset::StandardRoom)
    }
}

impl RssiFence {
    pub fn new(preset: RssiPreset) -> Self {
        Self {
            preset,
            custom_threshold: None,
            history: HashMap::new(),
            blocked_count: 0,
        }
    }

    pub fn preset(&self) -> RssiPreset {
        self.preset
    }

    pub fn threshold_dbm(&self) -> i16 {
        self.custom_threshold.unwrap_or_else(|| self.preset.threshold_dbm())
    }

    pub fn set_preset(&mut self, preset: RssiPreset) {
        self.preset = preset;
        self.custom_threshold = None;
    }

    pub fn set_custom_threshold(&mut self, dbm: i16) {
        self.custom_threshold = Some(dbm.clamp(-100, -30));
    }

    pub fn blocked_count(&self) -> u64 {
        self.blocked_count
    }

    pub fn reset_stats(&mut self) {
        self.blocked_count = 0;
        self.history.clear();
    }

    /// Evaluates whether a peer sighting / transfer request passes the meeting-room RSSI fence.
    /// If `rssi_dbm` is `None` (e.g., outbound request initiated from the board itself), it is allowed.
    pub fn evaluate(&mut self, peer_id: &str, rssi_dbm: Option<i16>) -> RssiDecision {
        let threshold = self.threshold_dbm();
        let Some(raw) = rssi_dbm else {
            return RssiDecision {
                allowed: true,
                smoothed_dbm: None,
                threshold_dbm: threshold,
            };
        };

        let samples = self.history.entry(peer_id.to_owned()).or_default();
        samples.push_back(raw);
        if samples.len() > MAX_SAMPLES_PER_PEER {
            samples.pop_front();
        }
        let sum: i32 = samples.iter().map(|&v| i32::from(v)).sum();
        let smoothed = (sum / samples.len() as i32) as i16;

        let allowed = self.preset == RssiPreset::Disabled || smoothed >= threshold;
        if !allowed {
            self.blocked_count += 1;
        }
        RssiDecision {
            allowed,
            smoothed_dbm: Some(smoothed),
            threshold_dbm: threshold,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_adjacent_room_and_allows_local_speaker() {
        let mut fence = RssiFence::new(RssiPreset::StandardRoom); // -68 dBm
        let neighbor = fence.evaluate("neighbor-iphone", Some(-79));
        assert!(!neighbor.allowed);
        assert_eq!(fence.blocked_count(), 1);

        let speaker = fence.evaluate("speaker-xiaomi", Some(-52));
        assert!(speaker.allowed);
        assert_eq!(speaker.smoothed_dbm, Some(-52));
    }

    #[test]
    fn smooths_single_noisy_drop() {
        let mut fence = RssiFence::new(RssiPreset::StandardRoom);
        assert!(fence.evaluate("p1", Some(-55)).allowed);
        assert!(fence.evaluate("p1", Some(-57)).allowed);
        // Transient body occlusion drop to -74 shouldn't immediately kill the peer.
        let decision = fence.evaluate("p1", Some(-74));
        assert!(decision.allowed);
        assert_eq!(decision.smoothed_dbm, Some(-62));
    }
}
