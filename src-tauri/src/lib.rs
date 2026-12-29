// SPDX-License-Identifier: GPL-2.0-only
mod pipe_client;
mod runtime;

use meepsend_coordinator::pipe_protocol::NekoDropPipeCommand;
use meepsend_coordinator::{
    BoardFile, CoordinatorSnapshot, FileCategory, PurgeSummary, RssiPreset, SessionVault,
    SingleNicCoordinator, TransferRequest,
};
use runtime::{DiscoveredPeer, EngineSupervisor, RawEngineEvent, RuntimeDiagnostics};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

pub struct AppState {
    board_name: Mutex<String>,
    auto_accept: Mutex<bool>,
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
    pub auto_accept: bool,
    pub session_id: String,
    pub auto_purge_minutes: u32,
    pub coordinator: CoordinatorSnapshot,
    pub awaiting_approval: Vec<TransferRequest>,
    pub files: Vec<BoardFile>,
    pub runtime: RuntimeDiagnostics,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedLocalFile {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PolledEngineEvent {
    Asked {
        request: TransferRequest,
    },
    #[serde(rename_all = "camelCase")]
    AutoAccepted {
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
    PeerFound {
        peer: DiscoveredPeer,
    },
    PeerGone {
        id: String,
    },
    #[serde(rename_all = "camelCase")]
    SendState {
        transfer_id: String,
        state: String,
        done: u64,
        total: Option<u64>,
        reason: Option<String>,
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
    let auto_accept = *state.auto_accept.lock().unwrap();
    let coordinator = state.coordinator.lock().unwrap().snapshot();
    let vault = state.vault.lock().unwrap();
    let session_dir = vault.session_dir();
    let awaiting_approval = state.awaiting_approval.lock().unwrap().clone();
    let runtime = state.supervisor.lock().unwrap().diagnostics(&session_dir);
    BoardStateDto {
        board_name,
        auto_accept,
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
    let session_dir = state.vault.lock().unwrap().session_dir();
    state.supervisor.lock().unwrap().diagnostics(&session_dir)
}

#[tauri::command]
fn start_live_engines(state: State<'_, AppState>) -> Result<String, String> {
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
fn set_auto_accept(enabled: bool, state: State<'_, AppState>) -> bool {
    let mut guard = state.auto_accept.lock().unwrap();
    *guard = enabled;
    *guard
}

#[tauri::command]
fn set_airdrop_looking(enabled: bool, state: State<'_, AppState>) -> Result<(), String> {
    if enabled {
        let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::Wake);
    }
    state
        .supervisor
        .lock()
        .unwrap()
        .set_airdrop_looking(enabled)
}

#[tauri::command]
fn send_files_to_peer(
    peer_id: String,
    file_paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    if file_paths.is_empty() {
        return Err("没有可发送的本地文件".to_owned());
    }
    let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::Wake);
    let transfer_id = format!("tx-{}", now_ms());
    state
        .supervisor
        .lock()
        .unwrap()
        .send_airdrop_files(&transfer_id, &peer_id, &file_paths)?;
    Ok(transfer_id)
}

#[tauri::command]
fn poll_engine_events(state: State<'_, AppState>) -> Vec<PolledEngineEvent> {
    let raw_events = state.supervisor.lock().unwrap().take_events();
    if raw_events.is_empty() {
        return Vec::new();
    }

    let dnd = state.coordinator.lock().unwrap().snapshot().do_not_disturb;
    let auto_accept = *state.auto_accept.lock().unwrap();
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
                } else if auto_accept {
                    state
                        .sender_names
                        .lock()
                        .unwrap()
                        .insert(request.id.clone(), request.peer_name.clone());
                    let _ = state
                        .supervisor
                        .lock()
                        .unwrap()
                        .answer_transfer(&request.id, true);
                    out.push(PolledEngineEvent::AutoAccepted { request });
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
                    file.local_path = full_path.to_string_lossy().into_owned();
                    file.category = FileCategory::from_filename(&file.name);
                    registered.push(file);
                }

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
            RawEngineEvent::PeerFound { peer } => {
                out.push(PolledEngineEvent::PeerFound { peer });
            }
            RawEngineEvent::PeerGone { id } => {
                out.push(PolledEngineEvent::PeerGone { id });
            }
            RawEngineEvent::SendState {
                transfer_id,
                state: tx_state,
                done,
                total,
                reason,
            } => {
                out.push(PolledEngineEvent::SendState {
                    transfer_id,
                    state: tx_state,
                    done,
                    total,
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
    let session_dir = state.vault.lock().unwrap().session_dir();
    if changed
        && state
            .supervisor
            .lock()
            .unwrap()
            .diagnostics(&session_dir)
            .workers_running
    {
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

    let next_dir = state.vault.lock().unwrap().session_dir();
    if state
        .supervisor
        .lock()
        .unwrap()
        .diagnostics(&next_dir)
        .workers_running
    {
        let board_name = state.board_name.lock().unwrap().clone();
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

#[tauri::command]
fn open_session_folder(state: State<'_, AppState>) -> Result<String, String> {
    let dir = state.vault.lock().unwrap().session_dir();
    let dir_str = dir.to_string_lossy().into_owned();
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("打开会议文件夹失败: {e}"))?;
    }
    Ok(dir_str)
}

#[tauri::command]
fn pick_local_files() -> Result<Vec<PickedLocalFile>, String> {
    #[cfg(windows)]
    {
        let script = concat!(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ",
            "Add-Type -AssemblyName System.Windows.Forms; ",
            "$d = New-Object System.Windows.Forms.OpenFileDialog; ",
            "$d.Title = 'MeepSend - 选择要发送或演示的文件'; ",
            "$d.Multiselect = $true; ",
            "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { ",
            "  $d.FileNames | ForEach-Object { Write-Output $_ } ",
            "}"
        );
        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script]);
        runtime::configure_background_command(&mut cmd);
        let output = cmd
            .output()
            .map_err(|e| format!("无法打开系统文件选择窗: {e}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut picked = Vec::new();
        for raw_line in stdout.lines() {
            let trimmed = raw_line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let p = Path::new(trimmed);
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| trimmed.to_owned());
            let size_bytes = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
            picked.push(PickedLocalFile {
                path: trimmed.to_owned(),
                name,
                size_bytes,
            });
        }
        Ok(picked)
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
fn save_text_note(
    title: String,
    content: String,
    state: State<'_, AppState>,
) -> Result<BoardFile, String> {
    let mut vault = state.vault.lock().unwrap();
    let safe_base: String = title
        .trim()
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .take(48)
        .collect();
    let file_name = if safe_base.is_empty() {
        format!("会议速记_{}.md", now_ms() % 100_000)
    } else if safe_base.ends_with(".md") || safe_base.ends_with(".txt") {
        safe_base
    } else {
        format!("{safe_base}.md")
    };
    let full_path = vault.session_dir().join(&file_name);
    std::fs::write(&full_path, content.as_bytes())
        .map_err(|e| format!("保存文本文件失败: {e}"))?;
    let received_at = now_ms();
    let mut file = vault.register_received_file(
        format!("note-{received_at}"),
        &file_name,
        content.len() as u64,
        "本机速记与剪贴板".to_owned(),
        meepsend_coordinator::Protocol::AirDrop,
        received_at,
    );
    file.local_path = full_path.to_string_lossy().into_owned();
    file.category = FileCategory::Document;
    Ok(file)
}

pub fn run() {
    let initial_session = format!("meeting-{}", now_ms());
    let vault = SessionVault::new(default_vault_root(), initial_session)
        .expect("failed to initialize MeepSend meeting session vault");

    if EngineSupervisor::is_service_pipe_reachable() {
        let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetModeOnDemand);
        let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetQuickReleaseOnDemand(true));
        let _ = pipe_client::send_pipe_command(&NekoDropPipeCommand::SetIdleSeconds(15));
    }

    let app_state = AppState {
        board_name: Mutex::new("3楼 · 创新大会议室".to_owned()),
        auto_accept: Mutex::new(false),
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
            set_auto_accept,
            set_airdrop_looking,
            send_files_to_peer,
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
            open_session_folder,
            pick_local_files,
            save_text_note,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MeepSend desktop shell");
}
