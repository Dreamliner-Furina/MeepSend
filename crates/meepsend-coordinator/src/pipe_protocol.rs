// SPDX-License-Identifier: GPL-2.0-only
//! Wire protocol models for communicating out-of-process with `NekoDropService`
//! (`\\.\pipe\nekodrop`) and `nekodrop-engine.exe` JSON-Lines workers.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const NEKODROP_CONTROL_PIPE: &str = r"\\.\pipe\nekodrop";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NekoDropPipeCommand {
    Status,
    SetModeOnDemand,
    SetQuickReleaseOnDemand(bool),
    SetIdleSeconds(u32),
    Wake,
    TransferDone,
    Stop,
}

impl NekoDropPipeCommand {
    /// Serializes into the exact JSON-Lines command schema expected by `NekoDropService`.
    pub fn to_json_line(&self) -> String {
        let payload: Value = match self {
            NekoDropPipeCommand::Status => json!({ "cmd": "status" }),
            NekoDropPipeCommand::SetModeOnDemand => json!({ "cmd": "mode", "mode": "on-demand" }),
            NekoDropPipeCommand::SetQuickReleaseOnDemand(on) => {
                json!({ "cmd": "quick-release-ondemand", "on": on })
            }
            NekoDropPipeCommand::SetIdleSeconds(secs) => {
                json!({ "cmd": "idle-seconds", "seconds": secs })
            }
            NekoDropPipeCommand::Wake => json!({ "cmd": "wake" }),
            NekoDropPipeCommand::TransferDone => json!({ "cmd": "transfer-done" }),
            NekoDropPipeCommand::Stop => json!({ "cmd": "stop" }),
        };
        format!("{payload}\n")
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "kebab-case")]
pub enum EngineEvent {
    ServiceState {
        effective_mode: String,
        radio: String,
        mode_changing: bool,
    },
    MtaBusy {
        id: String,
        on: bool,
    },
    Unknown,
}

impl EngineEvent {
    pub fn parse_json_line(line: &str) -> Self {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            return EngineEvent::Unknown;
        };
        if v["event"] == "state" || v["do"] == "service_state" {
            let effective_mode = v["effectiveMode"]
                .as_str()
                .or_else(|| v["mode"].as_str())
                .unwrap_or("on-demand")
                .to_owned();
            let radio = v["radio"].as_str().unwrap_or("off").to_owned();
            let mode_changing = v["modeChanging"].as_bool().unwrap_or(false);
            return EngineEvent::ServiceState {
                effective_mode,
                radio,
                mode_changing,
            };
        }
        if v["event"] == "busy" {
            return EngineEvent::MtaBusy {
                id: v["id"].as_str().unwrap_or_default().to_owned(),
                on: v["on"].as_bool().unwrap_or(false),
            };
        }
        EngineEvent::Unknown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_nekodrop_pipe_commands() {
        let line = NekoDropPipeCommand::SetQuickReleaseOnDemand(true).to_json_line();
        assert!(line.contains("\"cmd\":\"quick-release-ondemand\""));
        assert!(line.ends_with('\n'));
    }

    #[test]
    fn parses_service_state_event() {
        let ev = EngineEvent::parse_json_line(
            r#"{"event":"state","effectiveMode":"on-demand","radio":"off","modeChanging":false}"#,
        );
        assert_eq!(
            ev,
            EngineEvent::ServiceState {
                effective_mode: "on-demand".to_owned(),
                radio: "off".to_owned(),
                mode_changing: false,
            }
        );
    }
}
