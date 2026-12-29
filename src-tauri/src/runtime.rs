// SPDX-License-Identifier: GPL-2.0-only
//! Discovers and supervises the out-of-process `nekodrop-engine.exe` runtime on Windows.
//! Bridges JSON-Lines `asked` / `incoming` / `stored` / `lost` / `peer` / `peer_gone` / `send`
//! events and stdin commands (`answer`, `look`, `send`).

use meepsend_coordinator::{Direction, Protocol, TransferRequest};
use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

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
    pub session_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPeer {
    pub id: String,
    pub name: String,
    pub model: String,
    pub protocol: Protocol,
}

#[derive(Debug, Clone)]
pub enum RawEngineEvent {
    Asked {
        request: TransferRequest,
    },
    Progress {
        transfer_id: String,
        done: u64,
        total: Option<u64>,
    },
    Stored {
        transfer_id: String,
        protocol: Protocol,
        folder: String,
        names: Vec<String>,
    },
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

pub struct EngineSupervisor {
    airdrop_child: Option<Child>,
    airdrop_stdin: Option<ChildStdin>,
    mtav1_child: Option<Child>,
    mtav1_stdin: Option<ChildStdin>,
    event_queue: Arc<Mutex<Vec<RawEngineEvent>>>,
}

impl Default for EngineSupervisor {
    fn default() -> Self {
        Self {
            airdrop_child: None,
            airdrop_stdin: None,
            mtav1_child: None,
            mtav1_stdin: None,
            event_queue: Arc::new(Mutex::new(Vec::new())),
        }
    }
}

impl Drop for EngineSupervisor {
    fn drop(&mut self) {
        self.stop_all();
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub fn configure_background_command(cmd: &mut Command) {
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

fn push_event(queue: &Arc<Mutex<Vec<RawEngineEvent>>>, ev: RawEngineEvent) {
    if let Ok(mut guard) = queue.lock() {
        if guard.len() > 256 {
            let drain = guard.len() - 256;
            guard.drain(0..drain);
        }
        guard.push(ev);
    }
}

fn parse_airdrop_stdout_line(line: &str, queue: &Arc<Mutex<Vec<RawEngineEvent>>>) {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return;
    }
    let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
        return;
    };
    let Some(event) = v.get("event").and_then(Value::as_str) else {
        return;
    };

    match event {
        "asked" => {
            let raw_id = v.get("id").and_then(Value::as_str).unwrap_or("").trim();
            if raw_id.is_empty() {
                return;
            }
            let sender = v
                .get("sender")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    v.get("model")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })
                .unwrap_or("附近 Apple 设备")
                .to_owned();
            let model = v
                .get("model")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Apple AirDrop")
                .to_owned();
            let mut file_names: Vec<String> = v
                .get("files")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| item.get("name").and_then(Value::as_str))
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            if file_names.is_empty() {
                if let Some(urls) = v.get("urls").and_then(Value::as_array) {
                    if !urls.is_empty() {
                        file_names.push(format!("网页链接 ({} 条)", urls.len()));
                    }
                }
            }
            if file_names.is_empty() {
                file_names.push("未命名 AirDrop 文件".to_owned());
            }
            let total_bytes = v.get("total").and_then(Value::as_u64).unwrap_or_else(|| {
                v.get("files")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|item| item.get("size").and_then(Value::as_u64))
                            .sum()
                    })
                    .unwrap_or(0)
            });
            let peer_id = v
                .get("peer")
                .and_then(Value::as_str)
                .unwrap_or(raw_id)
                .to_owned();

            push_event(
                queue,
                RawEngineEvent::Asked {
                    request: TransferRequest {
                        id: format!("airdrop:{raw_id}"),
                        protocol: Protocol::AirDrop,
                        direction: Direction::Inbound,
                        peer_id,
                        peer_name: sender,
                        peer_brand: model,
                        rssi_dbm: None,
                        file_names,
                        total_bytes,
                        created_at_ms: now_ms(),
                    },
                },
            );
        }
        "incoming" => {
            let raw_id = v.get("id").and_then(Value::as_str).unwrap_or("").trim();
            if raw_id.is_empty() {
                return;
            }
            let done = v.get("done").and_then(Value::as_u64).unwrap_or(0);
            let total = v.get("total").and_then(Value::as_u64);
            push_event(
                queue,
                RawEngineEvent::Progress {
                    transfer_id: format!("airdrop:{raw_id}"),
                    done,
                    total,
                },
            );
        }
        "stored" => {
            let raw_id = v.get("id").and_then(Value::as_str).unwrap_or("").trim();
            if raw_id.is_empty() {
                return;
            }
            let folder = v
                .get("folder")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned();
            let names: Vec<String> = v
                .get("names")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            push_event(
                queue,
                RawEngineEvent::Stored {
                    transfer_id: format!("airdrop:{raw_id}"),
                    protocol: Protocol::AirDrop,
                    folder,
                    names,
                },
            );
        }
        "lost" => {
            let raw_id = v.get("id").and_then(Value::as_str).unwrap_or("").trim();
            let reason = v
                .get("reason")
                .and_then(Value::as_str)
                .unwrap_or("对端取消或连接中断")
                .to_owned();
            push_event(
                queue,
                RawEngineEvent::Lost {
                    transfer_id: format!("airdrop:{raw_id}"),
                    reason,
                },
            );
        }
        "peer" => {
            let id = v.get("id").and_then(Value::as_str).unwrap_or("").trim();
            if id.is_empty() {
                return;
            }
            let name = v
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    v.get("model")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })
                .unwrap_or("Apple 设备")
                .to_owned();
            let model = v
                .get("model")
                .and_then(Value::as_str)
                .unwrap_or("AirDrop")
                .to_owned();
            push_event(
                queue,
                RawEngineEvent::PeerFound {
                    peer: DiscoveredPeer {
                        id: id.to_owned(),
                        name,
                        model,
                        protocol: Protocol::AirDrop,
                    },
                },
            );
        }
        "peer_gone" => {
            let id = v.get("id").and_then(Value::as_str).unwrap_or("").trim();
            if !id.is_empty() {
                push_event(
                    queue,
                    RawEngineEvent::PeerGone {
                        id: id.to_owned(),
                    },
                );
            }
        }
        "send" => {
            let id = v.get("id").and_then(Value::as_str).unwrap_or("").trim();
            let state = v
                .get("state")
                .and_then(Value::as_str)
                .unwrap_or("sending")
                .to_owned();
            let done = v.get("done").and_then(Value::as_u64).unwrap_or(0);
            let total = v.get("total").and_then(Value::as_u64);
            let reason = v
                .get("reason")
                .and_then(Value::as_str)
                .map(str::to_owned);
            push_event(
                queue,
                RawEngineEvent::SendState {
                    transfer_id: id.to_owned(),
                    state,
                    done,
                    total,
                    reason,
                },
            );
        }
        "receiving" => {
            let on = v.get("on").and_then(Value::as_bool).unwrap_or(false);
            let port = v.get("port").and_then(Value::as_u64).unwrap_or(0);
            let reason = v.get("reason").and_then(Value::as_str).unwrap_or("");
            if on {
                push_event(
                    queue,
                    RawEngineEvent::Log {
                        level: "success".to_owned(),
                        message: format!("AirDrop 实时接收监听已就绪（端口 {port}）"),
                    },
                );
            } else if reason == "port_held" {
                push_event(
                    queue,
                    RawEngineEvent::Log {
                        level: "warn".to_owned(),
                        message: "AirDrop 端口被其他进程占用，建议关闭原版 nekodrop 窗口避免冲突"
                            .to_owned(),
                    },
                );
            } else if !reason.is_empty() {
                push_event(
                    queue,
                    RawEngineEvent::Log {
                        level: "info".to_owned(),
                        message: format!("AirDrop 接收状态变更：{reason}"),
                    },
                );
            }
        }
        "ready" => {
            push_event(
                queue,
                RawEngineEvent::Log {
                    level: "success".to_owned(),
                    message: "AirDrop 引擎初始化完成，等待手机投送".to_owned(),
                },
            );
        }
        "fatal" | "error" => {
            let detail = v
                .get("detail")
                .or_else(|| v.get("reason"))
                .and_then(Value::as_str)
                .unwrap_or("未知错误");
            push_event(
                queue,
                RawEngineEvent::Log {
                    level: "warn".to_owned(),
                    message: format!("AirDrop 引擎提示：{detail}"),
                },
            );
        }
        _ => {}
    }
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

    pub fn diagnostics(&self, session_dir: &Path) -> RuntimeDiagnostics {
        let engine = Self::find_engine_binary();
        RuntimeDiagnostics {
            platform: std::env::consts::OS,
            engine_detected: engine.is_some(),
            engine_path: engine.map(|p| p.to_string_lossy().into_owned()),
            service_pipe_reachable: Self::is_service_pipe_reachable(),
            workers_running: self.airdrop_child.is_some() || self.mtav1_child.is_some(),
            session_dir: session_dir.to_string_lossy().into_owned(),
        }
    }

    pub fn take_events(&self) -> Vec<RawEngineEvent> {
        let mut guard = self.event_queue.lock().unwrap_or_else(|e| e.into_inner());
        std::mem::take(&mut *guard)
    }

    /// Sends an explicit accept/decline response to the running `nekodrop-engine` worker over stdin.
    pub fn answer_transfer(&mut self, transfer_id: &str, accept: bool) -> Result<(), String> {
        if let Some(raw_id) = transfer_id.strip_prefix("airdrop:") {
            let sin = self
                .airdrop_stdin
                .as_mut()
                .ok_or_else(|| "AirDrop 引擎未运行，无法发送确认指令".to_owned())?;
            let msg = serde_json::json!({
                "do": "answer",
                "id": raw_id,
                "accept": accept,
            });
            writeln!(sin, "{msg}").map_err(|e| format!("写入 AirDrop 确认指令失败: {e}"))?;
            sin.flush()
                .map_err(|e| format!("刷新 AirDrop 确认指令失败: {e}"))?;
            return Ok(());
        }
        if let Some(raw_id) = transfer_id.strip_prefix("mtav1:") {
            if let Some(sin) = self.mtav1_stdin.as_mut() {
                let msg = serde_json::json!({
                    "do": "answer",
                    "id": raw_id,
                    "accept": accept,
                });
                let _ = writeln!(sin, "{msg}");
                let _ = sin.flush();
            }
            return Ok(());
        }
        Ok(())
    }

    /// Enables or disables AirDrop nearby peer discovery (`{"do":"look","on":...}`).
    pub fn set_airdrop_looking(&mut self, on: bool) -> Result<(), String> {
        let sin = self
            .airdrop_stdin
            .as_mut()
            .ok_or_else(|| "AirDrop 引擎未运行".to_owned())?;
        let msg = serde_json::json!({ "do": "look", "on": on });
        writeln!(sin, "{msg}").map_err(|e| format!("发送搜索指令失败: {e}"))?;
        sin.flush().map_err(|e| format!("刷新搜索指令失败: {e}"))?;
        Ok(())
    }

    /// Sends local disk files back to a discovered AirDrop peer.
    pub fn send_airdrop_files(
        &mut self,
        transfer_id: &str,
        peer_id: &str,
        files: &[String],
    ) -> Result<(), String> {
        let sin = self
            .airdrop_stdin
            .as_mut()
            .ok_or_else(|| "AirDrop 引擎未运行，无法发出文件".to_owned())?;
        let msg = serde_json::json!({
            "do": "send",
            "id": transfer_id,
            "peer": peer_id,
            "files": files,
        });
        writeln!(sin, "{msg}").map_err(|e| format!("写入发送指令失败: {e}"))?;
        sin.flush().map_err(|e| format!("刷新发送指令失败: {e}"))?;
        Ok(())
    }

    /// Launches `nekodrop-engine.exe` workers (`airdrop` and `mtav1`) scoped to the current meeting session folder.
    pub fn start_workers(&mut self, board_name: &str, session_dir: &Path) -> Result<String, String> {
        let engine = Self::find_engine_binary().ok_or_else(|| {
            "未检测到 nekodrop-engine.exe，请先安装 nekodrop 或运行 scripts\\fetch-nekodrop-engine.ps1".to_owned()
        })?;

        self.stop_all();
        let dest = session_dir.to_string_lossy().into_owned();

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
        if let Some(stdout) = airdrop.stdout.take() {
            let queue = Arc::clone(&self.event_queue);
            let _ = std::thread::Builder::new()
                .name("meepsend-airdrop-reader".into())
                .spawn(move || {
                    let reader = BufReader::new(stdout);
                    for line in reader.lines().map_while(Result::ok) {
                        parse_airdrop_stdout_line(&line, &queue);
                    }
                });
        }

        let mut mtav1_cmd = Command::new(&engine);
        mtav1_cmd
            .args(["mtav1", "--name", board_name, "--folder", &dest])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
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
