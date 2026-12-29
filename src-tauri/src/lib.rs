// SPDX-License-Identifier: GPL-2.0-only
mod pipe_client;
mod runtime;

use meepsend_coordinator::pipe_protocol::NekoDropPipeCommand;
use meepsend_coordinator::{
    BoardFile, CoordinatorSnapshot, FileCategory, PurgeSummary, RssiPreset, SessionVault,
    SingleNicCoordinator, TransferRequest,
};
use runtime::{EngineSupervisor, RawEngineEvent, RuntimeDiagnostics};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

pub struct AppState {
    board_name: Mutex<String>,
    coordinator: Mutex<SingleNicCoordinator>,
    vault: Mutex<SessionVault>,
    awaiting_approval: Mutex<Vec<TransferRequest>>,
    sender_names: Mutex<HashMap<String, String>>,
    supervisor: Mutex<EngineSupervisor>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardStateDto {
    pub board_name: String,
    pub session_id: String,
    pub auto_purge_minutes: u32,
    pub coordinator: CoordinatorSnapshot,
    pub awaiting_approval: Vec<TransferRequest>,
    pub files: Vec<BoardFile>,
    pub runtime: RuntimeDiagnostics,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PolledEngineEvent {
    Asked {
        request: TransferRequest,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        transfer_id: String,
        done: u64,
        total: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Stored {
        transfer_id: String,
        files: Vec<BoardFile>,
    },
    #[serde(rename_all = "camelCase")]
    Lost {
        transfer_id: String,
        reason: String,
    },
    Log {
        level: String,
        message: String,
    },
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn default_vault_root() -> PathBuf {
    #[cfg(windows)]
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local).join("MeepSend").join("sessions");
    }
    std::env::temp_dir().join("MeepSend").join("sessions")
}

#[tauri::command]
fn get_board_state(state: State<'_, AppState>) -> BoardStateDto {
    let board_name = state.board_name.lock().unwrap().clone();
    let coordinator = state.coordinator.lock().unwrap().snapshot();
    let vault = state.vault.lock().unwrap();
    let awaiting_approval = state.awaiting_approval.lock().unwrap().clone();
    let runtime = state.supervisor.lock().unwrap().diagnostics();
    BoardStateDto {
        board_name,
        session_id: vault.session_id().to_owned(),
        auto_purge_minutes: vault.auto_purge_minutes(),
        coordinator,
        awaiting_approval,
        files: vault.files().to_vec(),
        runtime,
    }
}

#[tauri::command]
fn get_runtime_diagnostics(state: State<'_, AppState>) -> RuntimeDiagnostics {
    state.supervisor.lock().unwrap().diagnostics()
}

#[tauri::command]
fn start_live_engines(state: State<'_, AppState>) -> Result<String, String> {
    // Enforce single-NIC On-Demand + quick release before bringing up dual offline workers.
    let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetModeOnDemand);
    let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetQuickReleaseOnDemand(true));
    let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetIdleSeconds(15));

    let board_name = state.board_name.lock().unwrap().clone();
    let session_dir = state.vault.lock().unwrap().session_dir();
    state
        .supervisor
        .lock()
        .unwrap()
        .start_workers(&board_name, &session_dir)
}

#[tauri::command]
fn poll_engine_events(state: State<'_, AppState>) -> Vec<PolledEngineEvent> {
    let raw_events = state.supervisor.lock().unwrap().take_events();
    if raw_events.is_empty() {
        return Vec::new();
    }

    let dnd = state.coordinator.lock().unwrap().snapshot().do_not_disturb;
    let mut out = Vec::with_capacity(raw_events.len());

    for ev in raw_events {
        match ev {
            RawEngineEvent::Asked { request } => {
                if dnd {
                    let _ = state
                        .supervisor
                        .lock()
                        .unwrap()
                        .answer_transfer(&request.id, false);
                    out.push(PolledEngineEvent::Log {
                        level: "warn".to_owned(),
                        message: format!(
                            "免打扰已开启，已自动拒绝来自 {} 的 AirDrop 请求",
                            request.peer_name
                        ),
                    });
                } else {
                    state
                        .sender_names
                        .lock()
                        .unwrap()
                        .insert(request.id.clone(), request.peer_name.clone());
                    let mut queue = state.awaiting_approval.lock().unwrap();
                    if !queue.iter().any(|r| r.id == request.id) {
                        queue.push(request.clone());
                    }
                    out.push(PolledEngineEvent::Asked { request });
                }
            }
            RawEngineEvent::Progress {
                transfer_id,
                done,
                total,
            } => {
                out.push(PolledEngineEvent::Progress {
                    transfer_id,
                    done,
                    total,
                });
            }
            RawEngineEvent::Stored {
                transfer_id,
                protocol,
                folder,
                names,
            } => {
                let sender_name = state
                    .sender_names
                    .lock()
                    .unwrap()
                    .remove(&transfer_id)
                    .unwrap_or_else(|| "附近 Apple 设备".to_owned());
                let received_at = now_ms();
                let mut registered = Vec::new();
                let mut vault = state.vault.lock().unwrap();

                for (idx, name) in names.iter().enumerate() {
                    let full_path = if folder.is_empty() {
                        vault.session_dir().join(name)
                    } else {
                        Path::new(&folder).join(name)
                    };
                    let size_bytes = std::fs::metadata(&full_path).map(|m| m.len()).unwrap_or(0);
                    let mut file = vault.register_received_file(
                        format!("{transfer_id}-{idx}-{received_at}"),
                        name,
                        size_bytes,
                        sender_name.clone(),
                        protocol,
                        received_at,
                    );
                    // Preserve the actual path written by `nekodrop-engine` so Explorer/Open always targets the exact file.
                    file.local_path = full_path.to_string_lossy().into_owned();
                    file.category = FileCategory::from_filename(&file.name);
                    registered.push(file);
                }

                // Inform NekoDropService that transfer finished so On-Demand NIC can return cleanly.
                let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::TransferDone);

                out.push(PolledEngineEvent::Stored {
                    transfer_id,
                    files: registered,
                });
            }
            RawEngineEvent::Lost {
                transfer_id,
                reason,
            } => {
                state.sender_names.lock().unwrap().remove(&transfer_id);
                state
                    .awaiting_approval
                    .lock()
                    .unwrap()
                    .retain(|r| r.id != transfer_id);
                out.push(PolledEngineEvent::Lost {
                    transfer_id,
                    reason,
                });
            }
            RawEngineEvent::Log { level, message } => {
                out.push(PolledEngineEvent::Log { level, message });
            }
        }
    }

    out
}

#[tauri::command]
fn set_board_name(name: String, state: State<'_, AppState>) -> String {
    let trimmed = name.trim();
    let (updated, changed) = {
        let mut guard = state.board_name.lock().unwrap();
        let next: String = trimmed.chars().take(32).collect();
        let changed = !next.is_empty() && *guard != next;
        if changed {
            *guard = next;
        }
        (guard.clone(), changed)
    };
    if changed && state.supervisor.lock().unwrap().diagnostics().workers_running {
        let session_dir = state.vault.lock().unwrap().session_dir();
        let _ = state
            .supervisor
            .lock()
            .unwrap()
            .start_workers(&updated, &session_dir);
    }
    updated
}

#[tauri::command]
fn set_rssi_preset(preset: RssiPreset, state: State<'_, AppState>) -> CoordinatorSnapshot {
    let mut coord = state.coordinator.lock().unwrap();
    coord.set_rssi_preset(preset);
    coord.snapshot()
}

#[tauri::command]
fn set_dnd(enabled: bool, state: State<'_, AppState>) -> CoordinatorSnapshot {
    let mut coord = state.coordinator.lock().unwrap();
    coord.set_do_not_disturb(enabled);
    coord.snapshot()
}

#[tauri::command]
fn set_idle_seconds(seconds: u32) -> Result<(), String> {
    let clamped = seconds.clamp(5, 60);
    pipe_client::send_pipe_command(&NekoDropPipeCommand::SetIdleSeconds(clamped))
}

#[tauri::command]
fn approve_transfer(
    transfer_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let mut notes = Vec::new();
    let req_opt = {
        let mut queue = state.awaiting_approval.lock().unwrap();
        queue
            .iter()
            .position(|r| r.id == transfer_id)
            .map(|idx| queue.remove(idx))
    };

    if transfer_id.starts_with("airdrop:") || transfer_id.starts_with("mtav1:") {
        state
            .supervisor
            .lock()
            .unwrap()
            .answer_transfer(&transfer_id, true)?;
        notes.push(format!("已向底层引擎发送接收确认 ({transfer_id})"));
    }

    if let Some(req) = req_opt {
        let actions = state.coordinator.lock().unwrap().submit_transfer(req);
        notes.extend(pipe_client::execute_coordinator_actions(&actions));
    }

    Ok(notes)
}

#[tauri::command]
fn reject_transfer(transfer_id: String, state: State<'_, AppState>) -> bool {
    if transfer_id.starts_with("airdrop:") || transfer_id.starts_with("mtav1:") {
        let _ = state
            .supervisor
            .lock()
            .unwrap()
            .answer_transfer(&transfer_id, false);
    }
    state.sender_names.lock().unwrap().remove(&transfer_id);
    let mut queue = state.awaiting_approval.lock().unwrap();
    let before = queue.len();
    queue.retain(|r| r.id != transfer_id);
    queue.len() < before
}

#[tauri::command]
fn purge_session(state: State<'_, AppState>) -> Result<PurgeSummary, String> {
    let next_id = format!("meeting-{}", now_ms());
    let summary = state
        .vault
        .lock()
        .unwrap()
        .purge_and_rotate(next_id)
        .map_err(|e| format!("清理会议临时文件失败: {e}"))?;

    // Point live workers to the newly rotated session directory if running.
    if state.supervisor.lock().unwrap().diagnostics().workers_running {
        let board_name = state.board_name.lock().unwrap().clone();
        let next_dir = state.vault.lock().unwrap().session_dir();
        let _ = state
            .supervisor
            .lock()
            .unwrap()
            .start_workers(&board_name, &next_dir);
    }

    Ok(summary)
}

#[tauri::command]
fn open_file_native(local_path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/C", "start", "", &local_path]);
        runtime::configure_background_command(&mut cmd);
        cmd.spawn().map_err(|e| format!("打开文件失败: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        eprintln!("[MeepSend::open-sim] Would open presentation file: {local_path}");
        Ok(())
    }
}

#[tauri::command]
fn open_containing_folder(local_path: String, state: State<'_, AppState>) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let path = Path::new(&local_path);
        if path.is_file() {
            let safe = local_path.replace('"', "");
            std::process::Command::new("explorer.exe")
                .raw_arg(format!("/select,\"{safe}\""))
                .spawn()
                .map_err(|e| format!("打开文件所在文件夹失败: {e}"))?;
            return Ok(());
        }
        let fallback_dir = path
            .parent()
            .filter(|p| p.is_dir())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| state.vault.lock().unwrap().session_dir());
        std::process::Command::new("explorer.exe")
            .arg(&fallback_dir)
            .spawn()
            .map_err(|e| format!("打开文件夹失败: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = state;
        eprintln!("[MeepSend::reveal-sim] Would reveal folder for: {local_path}");
        Ok(())
    }
}

pub fn run() {
    let initial_session = format!("meeting-{}", now_ms());
    let vault = SessionVault::new(default_vault_root(), initial_session)
        .expect("failed to initialize MeepSend meeting session vault");

    // On Windows, proactively place NekoDropService into On-Demand + QuickRelease if running.
    if EngineSupervisor::is_service_pipe_reachable() {
        let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetModeOnDemand);
        let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetQuickReleaseOnDemand(true));
        let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetIdleSeconds(15));
    }

    let app_state = AppState {
        board_name: Mutex::new("3楼 · 创新大会议室".to_owned()),
        coordinator: Mutex::new(SingleNicCoordinator::default()),
        vault: Mutex::new(vault),
        awaiting_approval: Mutex::new(Vec::new()),
        sender_names: Mutex::new(HashMap::new()),
        supervisor: Mutex::new(EngineSupervisor::default()),
    };

    tauri::Builder::default()
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            get_board_state,
            get_runtime_diagnostics,
            start_live_engines,
            poll_engine_events,
            set_board_name,
            set_rssi_preset,
            set_dnd,
            set_idle_seconds,
            approve_transfer,
            reject_transfer,
            purge_session,
            open_file_native,
            open_containing_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MeepSend desktop shell");
}
