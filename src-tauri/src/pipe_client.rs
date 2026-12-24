// SPDX-License-Identifier: GPL-2.0-only
//! Out-of-process control pipe bridge to `NekoDropService` (`\\.\pipe\nekodrop`).

use meepsend_coordinator::pipe_protocol::{NekoDropPipeCommand, NEKODROP_CONTROL_PIPE};
use meepsend_coordinator::CoordinatorAction;

#[cfg(windows)]
use std::fs::OpenOptions;
#[cfg(windows)]
use std::io::Write;

pub fn send_pipe_command(cmd: &NekoDropPipeCommand) -> Result<(), String> {
    let line = cmd.to_json_line();
    #[cfg(windows)]
    {
        let mut pipe = OpenOptions::new()
            .write(true)
            .open(NEKODROP_CONTROL_PIPE)
            .map_err(|e| format!("无法连接 NekoDropService 控制管道 ({NEKODROP_CONTROL_PIPE}): {e}"))?;
        pipe.write_all(line.as_bytes())
            .map_err(|e| format!("写入控制管道失败: {e}"))?;
        pipe.flush().map_err(|e| format!("刷新控制管道失败: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        eprintln!("[MeepSend::pipe-sim] -> {NEKODROP_CONTROL_PIPE}: {}", line.trim());
        Ok(())
    }
}

pub fn execute_coordinator_actions(actions: &[CoordinatorAction]) -> Vec<String> {
    let mut notes = Vec::new();
    for action in actions {
        match action {
            CoordinatorAction::EnsureOnDemandMode {
                quick_release,
                idle_seconds,
            } => {
                let _ = send_pipe_command(&NekoDropPipeCommand::SetModeOnDemand);
                let _ = send_pipe_command(&NekoDropPipeCommand::SetQuickReleaseOnDemand(
                    *quick_release,
                ));
                let _ = send_pipe_command(&NekoDropPipeCommand::SetIdleSeconds(*idle_seconds));
                notes.push(format!(
                    "已强制单卡按需模式 (quick_release={quick_release}, idle={idle_seconds}s)"
                ));
            }
            CoordinatorAction::WakeAirDrop { transfer_id } => {
                let _ = send_pipe_command(&NekoDropPipeCommand::Wake);
                notes.push(format!("已唤醒 AirDrop 无线电 ({transfer_id})"));
            }
            CoordinatorAction::ReleaseAirDropToWindows => {
                let _ = send_pipe_command(&NekoDropPipeCommand::TransferDone);
                notes.push("已通知 NekoDropService 立即归还网卡给 Windows 原厂驱动".to_owned());
            }
            CoordinatorAction::SetMtaRadioYield { on } => {
                notes.push(format!("通知 nekodrop-mtav1 radio_yield={on}"));
            }
            CoordinatorAction::StartTransfer { request } => {
                notes.push(format!(
                    "开始传输 [{}] {} -> {:?}",
                    request.protocol.display_name(),
                    request.peer_name,
                    request.file_names
                ));
            }
            CoordinatorAction::QueuedForNic {
                transfer_id,
                protocol,
                position,
            } => {
                notes.push(format!(
                    "单网卡排队 #{position}: [{}] ({transfer_id})",
                    protocol.display_name()
                ));
            }
            CoordinatorAction::DroppedByPolicy {
                peer_name, reason, ..
            } => {
                notes.push(format!("已拦截来件 ({peer_name}): {reason}"));
            }
        }
    }
    notes
}
