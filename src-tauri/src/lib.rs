// SPDX-License-Identifier: GPL-2.0-only
mod pipe_client;
mod runtime;

use meepsend_coordinator::pipe_protocol::NekoDropPipeCommand;
use meepsend_coordinator::{
    BoardFile, CoordinatorSnapshot, PurgeSummary, RssiPreset, SessionVault, SingleNicCoordinator,
    TransferRequest,
};
use runtime::{EngineSupervisor, RuntimeDiagnostics};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

pub struct AppState {
    board_name: Mutex<String>,
    coordinator: Mutex<SingleNicCoordinator>,
    vault: Mutex<SessionVault>,
    awaiting_approval: Mutex<Vec<TransferRequest>>,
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
    let req = {
        let mut queue = state.awaiting_approval.lock().unwrap();
        let idx = queue
            .iter()
            .position(|r| r.id == transfer_id)
            .ok_or_else(|| "找不到待确认的传输请求".to_owned())?;
        queue.remove(idx)
    };
    let actions = state.coordinator.lock().unwrap().submit_transfer(req);
    Ok(pipe_client::execute_coordinator_actions(&actions))
}

#[tauri::command]
fn reject_transfer(transfer_id: String, state: State<'_, AppState>) -> bool {
    let mut queue = state.awaiting_approval.lock().unwrap();
    let before = queue.len();
    queue.retain(|r| r.id != transfer_id);
    queue.len() < before
}

#[tauri::command]
fn purge_session(state: State<'_, AppState>) -> Result<PurgeSummary, String> {
    let next_id = format!("meeting-{}", now_ms());
    state
        .vault
        .lock()
        .unwrap()
        .purge_and_rotate(next_id)
        .map_err(|e| format!("清理会议临时文件失败: {e}"))
}

#[tauri::command]
fn open_file_native(local_path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &local_path])
            .spawn()
            .map_err(|e| format!("打开文件失败: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        eprintln!("[MeepSend::open-sim] Would open presentation file: {local_path}");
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
        supervisor: Mutex::new(EngineSupervisor::default()),
    };

    tauri::Builder::default()
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            get_board_state,
            get_runtime_diagnostics,
            start_live_engines,
            set_board_name,
            set_rssi_preset,
            set_dnd,
            set_idle_seconds,
            approve_transfer,
            reject_transfer,
            purge_session,
            open_file_native,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MeepSend desktop shell");
}
