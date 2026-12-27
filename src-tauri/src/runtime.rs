// SPDX-License-Identifier: GPL-2.0-only
//! Discovers and supervises the out-of-process `nekodrop-engine.exe` runtime on Windows.
//! Keeps MeepSend cleanly decoupled at the OS process / IPC boundary.

use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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
    airdrop_stdin: Option<ChildStdin>,
    mtav1_child: Option<Child>,
    mtav1_stdin: Option<ChildStdin>,
}

impl Default for EngineSupervisor {
    fn default() -> Self {
        Self {
            airdrop_child: None,
            airdrop_stdin: None,
            mtav1_child: None,
            mtav1_stdin: None,
        }
    }
}

impl Drop for EngineSupervisor {
    fn drop(&mut self) {
        self.stop_all();
    }
}

fn configure_background_command(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

#[cfg(windows)]
fn service_installed_engine_path() -> Option<PathBuf> {
    let mut cmd = Command::new("reg");
    cmd.args([
        "query",
        r"HKLM\SYSTEM\CurrentControlSet\Services\NekoDropService",
        "/v",
        "ImagePath",
    ]);
    configure_background_command(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        if line.contains("ImagePath") {
            // Line looks like: `ImagePath    REG_EXPAND_SZ    "D:\nekodrop\nekodrop-engine.exe" service`
            if let Some(idx) = line.to_ascii_lowercase().find("nekodrop-engine.exe") {
                let before_end = &line[..idx + "nekodrop-engine.exe".len()];
                let start = before_end
                    .rfind('"')
                    .map(|i| i + 1)
                    .or_else(|| before_end.rfind("    ").map(|i| i + 4))
                    .unwrap_or(0);
                let candidate = PathBuf::from(before_end[start..].trim());
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

impl EngineSupervisor {
    /// Locates `nekodrop-engine.exe` from NekoDropService registration, standard Windows paths, or `./runtime/`.
    pub fn find_engine_binary() -> Option<PathBuf> {
        let mut candidates: Vec<PathBuf> = Vec::new();

        #[cfg(windows)]
        if let Some(svc_bin) = service_installed_engine_path() {
            candidates.push(svc_bin);
        }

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
                    PathBuf::from(&local)
                        .join("MeepSend")
                        .join("runtime")
                        .join("nekodrop")
                        .join("nekodrop-engine.exe"),
                );
                candidates.push(
                    PathBuf::from(local)
                        .join("Programs")
                        .join("nekodrop")
                        .join("nekodrop-engine.exe"),
                );
            }
            for drive in ["C:", "D:", "E:", "F:"] {
                candidates.push(PathBuf::from(format!(r"{drive}\nekodrop\nekodrop-engine.exe")));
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
            "未检测到 nekodrop-engine.exe，请先安装 nekodrop 或运行 scripts\\fetch-nekodrop-engine.ps1".to_owned()
        })?;

        self.stop_all();
        let dest = session_dir.to_string_lossy().into_owned();

        // Upstream `nekodrop-engine airdrop` uses `--outdir` (prompt-on-receive is default).
        let mut airdrop_cmd = Command::new(&engine);
        airdrop_cmd
            .args(["airdrop", "--name", board_name, "--outdir", &dest])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        configure_background_command(&mut airdrop_cmd);
        let mut airdrop = airdrop_cmd
            .spawn()
            .map_err(|e| format!("启动 AirDrop 引擎失败: {e}"))?;
        let airdrop_stdin = airdrop.stdin.take();

        // Upstream `nekodrop-engine mtav1` uses `--folder` and enters discoverable mode via stdin JSON `config`.
        let mut mtav1_cmd = Command::new(&engine);
        mtav1_cmd
            .args(["mtav1", "--name", board_name, "--folder", &dest])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        configure_background_command(&mut mtav1_cmd);
        let mut mtav1 = mtav1_cmd
            .spawn()
            .map_err(|e| format!("启动小米/互传 MTA v1 引擎失败: {e}"))?;
        let mut mtav1_stdin = mtav1.stdin.take();
        if let Some(ref mut sin) = mtav1_stdin {
            let cfg = serde_json::json!({
                "do": "config",
                "values": {
                    "discoverable": true,
                    "takeAll": false,
                    "deviceName": board_name,
                }
            });
            let _ = writeln!(sin, "{cfg}");
            let _ = sin.flush();
        }

        self.airdrop_child = Some(airdrop);
        self.airdrop_stdin = airdrop_stdin;
        self.mtav1_child = Some(mtav1);
        self.mtav1_stdin = mtav1_stdin;
        Ok(format!("已拉起离线双引擎 ({})", engine.display()))
    }

    pub fn stop_all(&mut self) {
        self.airdrop_stdin.take();
        self.mtav1_stdin.take();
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
