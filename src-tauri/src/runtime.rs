// SPDX-License-Identifier: GPL-2.0-only
//! Discovers and supervises the out-of-process `nekodrop-engine.exe` runtime on Windows.
//! Keeps MeepSend cleanly decoupled at the OS process / IPC boundary.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeDiagnostics {
    pub platform: &'static str,
    pub engine_detected: bool,
    pub engine_path: Option<String>,
    pub service_pipe_reachable: bool,
    pub workers_running: bool,
}

pub struct EngineSupervisor {
    airdrop_child: Option<Child>,
    mtav1_child: Option<Child>,
}

impl Default for EngineSupervisor {
    fn default() -> Self {
        Self {
            airdrop_child: None,
            mtav1_child: None,
        }
    }
}

impl Drop for EngineSupervisor {
    fn drop(&mut self) {
        self.stop_all();
    }
}

impl EngineSupervisor {
    /// Locates `nekodrop-engine.exe` in standard Windows install locations or local `./runtime/`.
    pub fn find_engine_binary() -> Option<PathBuf> {
        let mut candidates: Vec<PathBuf> = Vec::new();

        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("runtime").join("nekodrop").join("nekodrop-engine.exe"));
                candidates.push(dir.join("nekodrop-engine.exe"));
            }
        }

        #[cfg(windows)]
        {
            if let Ok(pf) = std::env::var("ProgramFiles") {
                candidates.push(PathBuf::from(pf).join("nekodrop").join("nekodrop-engine.exe"));
            }
            if let Ok(local) = std::env::var("LOCALAPPDATA") {
                candidates.push(
                    PathBuf::from(local)
                        .join("MeepSend")
                        .join("runtime")
                        .join("nekodrop")
                        .join("nekodrop-engine.exe"),
                );
            }
        }

        candidates.into_iter().find(|p| p.is_file())
    }

    pub fn is_service_pipe_reachable() -> bool {
        #[cfg(windows)]
        {
            std::fs::OpenOptions::new()
                .write(true)
                .open(meepsend_coordinator::pipe_protocol::NEKODROP_CONTROL_PIPE)
                .is_ok()
        }
        #[cfg(not(windows))]
        {
            false
        }
    }

    pub fn diagnostics(&self) -> RuntimeDiagnostics {
        let engine = Self::find_engine_binary();
        RuntimeDiagnostics {
            platform: std::env::consts::OS,
            engine_detected: engine.is_some(),
            engine_path: engine.map(|p| p.to_string_lossy().into_owned()),
            service_pipe_reachable: Self::is_service_pipe_reachable(),
            workers_running: self.airdrop_child.is_some() || self.mtav1_child.is_some(),
        }
    }

    /// Launches `nekodrop-engine.exe` workers (`airdrop` and `mtav1`) scoped to the current meeting session folder.
    pub fn start_workers(&mut self, board_name: &str, session_dir: &Path) -> Result<String, String> {
        let engine = Self::find_engine_binary().ok_or_else(|| {
            "未检测到 nekodrop-engine.exe，请先运行 scripts\\fetch-nekodrop-engine.ps1 安装底层引擎".to_owned()
        })?;

        self.stop_all();
        let dest = session_dir.to_string_lossy().into_owned();

        let airdrop = Command::new(&engine)
            .args(["airdrop", "--name", board_name, "--dir", &dest, "--ask"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("启动 AirDrop 引擎失败: {e}"))?;

        let mtav1 = Command::new(&engine)
            .args(["mtav1", "--name", board_name, "--save-folder", &dest])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("启动小米 MTA v1 引擎失败: {e}"))?;

        self.airdrop_child = Some(airdrop);
        self.mtav1_child = Some(mtav1);
        Ok(format!("已拉起离线双引擎 ({})", engine.display()))
    }

    pub fn stop_all(&mut self) {
        if let Some(mut c) = self.airdrop_child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        if let Some(mut c) = self.mtav1_child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}
