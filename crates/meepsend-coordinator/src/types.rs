// SPDX-License-Identifier: GPL-2.0-only
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Protocol {
    /// Apple native AirDrop over AWDL + BLE 0x004C.
    AirDrop,
    /// Xiaomi / vivo / Honor / Meizu / OPPO Mutual Transfer Alliance v1 over BLE 0x3331 + Wi-Fi Direct.
    XiaomiMtaV1,
}

impl Protocol {
    pub fn display_name(self) -> &'static str {
        match self {
            Protocol::AirDrop => "Apple AirDrop",
            Protocol::XiaomiMtaV1 => "小米互传 / MTA v1",
        }
    }

    pub fn needs_windows_native_wlan(self) -> bool {
        matches!(self, Protocol::XiaomiMtaV1)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Direction {
    Inbound,
    Outbound,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FileCategory {
    Presentation,
    Document,
    Image,
    Video,
    Other,
}

impl FileCategory {
    pub fn from_filename(name: &str) -> Self {
        let ext = name
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        match ext.as_str() {
            "ppt" | "pptx" | "key" | "odp" => FileCategory::Presentation,
            "pdf" | "doc" | "docx" | "xls" | "xlsx" | "txt" | "md" => FileCategory::Document,
            "jpg" | "jpeg" | "png" | "heic" | "webp" | "gif" | "bmp" => FileCategory::Image,
            "mp4" | "mov" | "mkv" | "webm" | "avi" => FileCategory::Video,
            _ => FileCategory::Other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferRequest {
    pub id: String,
    pub protocol: Protocol,
    pub direction: Direction,
    pub peer_id: String,
    pub peer_name: String,
    pub peer_brand: String,
    pub rssi_dbm: Option<i16>,
    pub file_names: Vec<String>,
    pub total_bytes: u64,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TransferStatus {
    AwaitingApproval,
    QueuedForNic,
    Transferring,
    Completed,
    Rejected,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardFile {
    pub id: String,
    pub name: String,
    pub local_path: String,
    pub size_bytes: u64,
    pub category: FileCategory,
    pub sender_name: String,
    pub protocol: Protocol,
    pub received_at_ms: u64,
}
