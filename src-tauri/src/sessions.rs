use crate::local::LocalSession;
use crate::models::*;
use crate::ssh::{open_ssh, ServerKey, SshClientHandler, SshConnectParams};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use portable_pty::{ChildKiller, MasterPty};
use russh::client::{Handle, Msg};
use russh::{ChannelMsg, ChannelWriteHalf};
use russh_sftp::client::SftpSession;
use std::collections::HashMap;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use std::time::Duration;
use tokio::sync::{watch, Mutex as AsyncMutex};
use tokio::task::AbortHandle;
use tokio::time::timeout;
use uuid::Uuid;

pub trait SessionEvents: Send + Sync {
    fn terminal_data(&self, session_id: &str, data: &[u8]);
    fn terminal_exit(&self, session_id: &str, reason: &str, exit_code: Option<i32>);
}

pub struct AppEvents {
    app: AppHandle,
}

impl AppEvents {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl SessionEvents for AppEvents {
    fn terminal_data(&self, session_id: &str, data: &[u8]) {
        let _ = self.app.emit(
            "terminal-data",
            TerminalDataEvent {
                session_id: session_id.to_string(),
                data: B64.encode(data),
            },
        );
    }

    fn terminal_exit(&self, session_id: &str, reason: &str, exit_code: Option<i32>) {
        let _ = self.app.emit(
            "terminal-exit",
            TerminalExitEvent {
                session_id: session_id.to_string(),
                reason: reason.to_string(),
                exit_code,
            },
        );
    }
}

struct LocalEntry {
    master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SftpMode {
    Subsystem,
    Exec,
}

impl SftpMode {
    pub fn as_str(self) -> &'static str {
        match self {
            SftpMode::Subsystem => "subsystem",
            SftpMode::Exec => "exec",
        }
    }
}

#[derive(Clone)]
pub struct SftpState {
    pub session: Arc<SftpSession>,
    pub mode: SftpMode,
}

enum SessionKind {
    Ssh {
        _handle: Handle<SshClientHandler>,
        writer: Arc<ChannelWriteHalf<Msg>>,
        sftp: AsyncMutex<Option<SftpState>>,
    },
    Local(LocalEntry),
}

struct SessionEntry {
    kind: SessionKind,
    gate: watch::Sender<bool>,
    started: AtomicBool,
    abort: Mutex<Option<AbortHandle>>,
}

async fn open_sftp_subsystem(handle: &Handle<SshClientHandler>) -> Result<Arc<SftpSession>, AppError> {
    let channel = handle.channel_open_session().await.map_err(|e| {
        AppError::new("SFTP_ERROR", format!("无法打开 SFTP 通道：{e}"))
    })?;
    channel.request_subsystem(true, "sftp").await.map_err(|e| {
        AppError::new("SFTP_ERROR", format!("服务器可能未启用 SFTP 子系统：{e}"))
    })?;
    let session = timeout(Duration::from_secs(8), SftpSession::new(channel.into_stream()))
        .await
        .map_err(|_| AppError::new("SFTP_ERROR", "初始化 SFTP 会话超时"))?
        .map_err(|e| AppError::new("SFTP_ERROR", format!("初始化 SFTP 会话失败：{e}")))?;
    Ok(Arc::new(session))
}

async fn open_sftp_exec(handle: &Handle<SshClientHandler>, command: &str) -> Result<Arc<SftpSession>, AppError> {
    let channel = handle.channel_open_session().await.map_err(|e| {
        AppError::new("SFTP_ERROR", format!("无法打开兼容模式通道：{e}"))
    })?;
    channel.exec(true, command.to_string()).await.map_err(|e| {
        AppError::new("SFTP_ERROR", format!("无法执行 sftp-server：{e}"))
    })?;
    let session = timeout(Duration::from_secs(8), SftpSession::new(channel.into_stream()))
        .await
        .map_err(|_| AppError::new("SFTP_ERROR", "兼容模式初始化超时"))?
        .map_err(|e| AppError::new("SFTP_ERROR", format!("兼容模式初始化失败：{e}")))?;
    Ok(Arc::new(session))
}

fn sftp_exec_candidates() -> Vec<String> {
    vec![
        "sh -c 'for p in /usr/lib/openssh/sftp-server /usr/libexec/openssh/sftp-server /usr/lib/ssh/sftp-server /usr/lib/sftp-server /usr/libexec/sftp-server /usr/local/libexec/openssh/sftp-server /usr/local/libexec/sftp-server /usr/local/lib/openssh/sftp-server; do if [ -x \"$p\" ]; then exec \"$p\"; fi; done; p=$(command -v sftp-server 2>/dev/null); if [ -n \"$p\" ]; then exec \"$p\"; fi; exit 127'".to_string(),
        "sftp-server".to_string(),
        "/usr/lib/openssh/sftp-server".to_string(),
        "/usr/libexec/openssh/sftp-server".to_string(),
        "/usr/lib/ssh/sftp-server".to_string(),
        "/usr/lib/sftp-server".to_string(),
        "/usr/libexec/sftp-server".to_string(),
        "sftp-server.exe".to_string(),
        "C:\\Windows\\System32\\OpenSSH\\sftp-server.exe".to_string(),
    ]
}

async fn exec_capture(
    handle: &Handle<SshClientHandler>,
    command: &str,
) -> Result<(Vec<u8>, Vec<u8>, Option<u32>), AppError> {
    let work = async {
        let mut channel = handle.channel_open_session().await.map_err(|e| {
            AppError::new("MONITOR_ERROR", format!("无法打开状态采集通道：{e}"))
        })?;
        channel.exec(true, command.to_string()).await.map_err(|e| {
            AppError::new("MONITOR_ERROR", format!("无法执行状态采集命令：{e}"))
        })?;
        let mut stdout = Vec::new();
        let mut stderr = Vec::new();
        let mut exit_status = None;
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Data { data }) => stdout.extend_from_slice(&data),
                Some(ChannelMsg::ExtendedData { data, .. }) => stderr.extend_from_slice(&data),
                Some(ChannelMsg::ExitStatus { exit_status: status }) => exit_status = Some(status),
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                _ => {}
            }
        }
        Ok::<_, AppError>((stdout, stderr, exit_status))
    };
    timeout(Duration::from_secs(12), work)
        .await
        .map_err(|_| AppError::new("MONITOR_ERROR", "读取服务器状态超时"))?
}

pub(crate) async fn open_sftp_backend(handle: &Handle<SshClientHandler>) -> Result<SftpState, AppError> {
    match open_sftp_subsystem(handle).await {
        Ok(session) => Ok(SftpState {
            session,
            mode: SftpMode::Subsystem,
        }),
        Err(subsystem_err) => {
            let mut last_error = subsystem_err.message.clone();
            for command in sftp_exec_candidates() {
                match open_sftp_exec(handle, &command).await {
                    Ok(session) => {
                        return Ok(SftpState {
                            session,
                            mode: SftpMode::Exec,
                        })
                    }
                    Err(err) => last_error = err.message,
                }
            }
            Err(AppError::new(
                "SFTP_ERROR",
                format!(
                    "服务器未启用 SFTP 子系统，且无法通过 SSH 兼容模式启动 sftp-server（{last_error}）。请在服务器 sshd_config 中启用 Subsystem sftp，或安装 openssh-sftp-server 后重试。"
                ),
            ))
        }
    }
}

pub struct ConnectSshOutcome {
    pub response: ConnectResponse,
    pub server_key: ServerKey,
}

pub struct SessionManager {
    sessions: Mutex<HashMap<String, Arc<SessionEntry>>>,
    events: Arc<dyn SessionEvents>,
}

async fn wait_gate(mut rx: watch::Receiver<bool>) -> bool {
    if *rx.borrow() {
        return true;
    }
    loop {
        match rx.changed().await {
            Ok(()) => {
                if *rx.borrow() {
                    return true;
                }
            }
            Err(_) => return false,
        }
    }
}

impl SessionManager {
    pub fn new(events: Arc<dyn SessionEvents>) -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            events,
        }
    }

    fn insert(&self, id: String, entry: Arc<SessionEntry>, abort: AbortHandle) {
        if let Ok(mut guard) = entry.abort.lock() {
            *guard = Some(abort);
        }
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, entry);
    }

    fn entry(&self, session_id: &str) -> Result<Arc<SessionEntry>, AppError> {
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(session_id)
            .cloned()
            .ok_or_else(|| AppError::new("SESSION_NOT_FOUND", "会话不存在或已关闭"))
    }

    /// Removes a session from the registry. Called by reader tasks on natural exit.
    fn finish(&self, session_id: &str) {
        let _ = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(session_id);
    }

    pub async fn connect_ssh(
        self: &Arc<Self>,
        params: SshConnectParams,
        title: String,
        initial_command: Option<String>,
    ) -> Result<ConnectSshOutcome, AppError> {
        let conn = open_ssh(params).await?;
        let jump_handles = conn.jump_handles;
        let session_id = format!("ssh-{}", Uuid::new_v4().simple());
        let (gate_tx, gate_rx) = watch::channel(false);
        let writer = Arc::new(conn.writer);
        let events = self.events.clone();
        let manager = Arc::clone(self);
        let sid = session_id.clone();
        let writer_for_task = Arc::clone(&writer);

        let task = tokio::spawn(async move {
            // Keep jump-host connections alive for the whole lifetime of this session.
            let _jump_handles = jump_handles;
            if !wait_gate(gate_rx).await {
                return;
            }
            if let Some(cmd) = initial_command.as_deref() {
                let cmd = cmd.trim();
                if !cmd.is_empty() {
                    let _ = writer_for_task
                        .data_bytes(format!("{cmd}\r").into_bytes())
                        .await;
                }
            }
            let mut read_half = conn.read_half;
            let mut exit_code: Option<i32> = None;
            let mut signal_reason: Option<String> = None;
            loop {
                match read_half.wait().await {
                    Some(ChannelMsg::Data { data }) => {
                        events.terminal_data(&sid, &data);
                    }
                    Some(ChannelMsg::ExtendedData { data, .. }) => {
                        events.terminal_data(&sid, &data);
                    }
                    Some(ChannelMsg::ExitStatus { exit_status }) => {
                        exit_code = Some(exit_status as i32);
                    }
                    Some(ChannelMsg::ExitSignal { signal_name, .. }) => {
                        signal_reason = Some(format!("远程进程被信号终止：{signal_name:?}"));
                    }
                    Some(ChannelMsg::Close) | Some(ChannelMsg::Eof) | None => break,
                    _ => {}
                }
            }
            let reason = signal_reason.unwrap_or_else(|| match exit_code {
                Some(0) => "远程会话已结束（退出码 0）".to_string(),
                Some(code) => format!("远程会话已结束（退出码 {code}）"),
                None => "与服务器的连接已断开".to_string(),
            });
            // Dropping the session entry disconnects the SSH handle.
            manager.finish(&sid);
            events.terminal_exit(&sid, &reason, exit_code);
        });

        let entry = Arc::new(SessionEntry {
            kind: SessionKind::Ssh {
                _handle: conn.handle,
                writer,
                sftp: AsyncMutex::new(None),
            },
            gate: gate_tx,
            started: AtomicBool::new(false),
            abort: Mutex::new(None),
        });
        let abort = task.abort_handle();
        self.insert(session_id.clone(), entry, abort);

        Ok(ConnectSshOutcome {
            response: ConnectResponse {
                session_id,
                title,
                host_key_fingerprint: Some(conn.server_key.fingerprint.clone()),
            },
            server_key: conn.server_key,
        })
    }

    pub async fn connect_local(
        self: &Arc<Self>,
        local: LocalSession,
        cols: u16,
        rows: u16,
        title: String,
        initial_command: Option<String>,
    ) -> Result<ConnectResponse, AppError> {
        // Validate/adjust the pty size on the master before handing it over.
        local.resize(cols, rows)?;
        let session_id = format!("local-{}", Uuid::new_v4().simple());
        let (gate_tx, gate_rx) = watch::channel(false);
        let LocalSession {
            master,
            writer,
            killer,
            mut data_rx,
            mut exit_rx,
        } = local;

        let events = self.events.clone();
        let manager = Arc::clone(self);
        let sid = session_id.clone();
        let writer_for_task = Arc::clone(&writer);

        let task = tokio::spawn(async move {
            if !wait_gate(gate_rx).await {
                return;
            }
            if let Some(cmd) = initial_command.as_deref() {
                let cmd = cmd.trim();
                if !cmd.is_empty() {
                    let data = format!("{cmd}\r");
                    let w = Arc::clone(&writer_for_task);
                    let _ = tokio::task::spawn_blocking(move || {
                        let mut guard = w.lock().unwrap_or_else(|e| e.into_inner());
                        let _ = guard.write_all(data.as_bytes());
                        let _ = guard.flush();
                    })
                    .await;
                }
            }
            // On Windows ConPTY the output pipe can stay open after the child exits,
            // so watch the process status and the pipe concurrently.
            let mut exit_status: Option<std::io::Result<portable_pty::ExitStatus>> = None;
            loop {
                tokio::select! {
                    maybe = data_rx.recv() => {
                        match maybe {
                            Some(chunk) => events.terminal_data(&sid, &chunk),
                            None => {
                                if exit_status.is_none() {
                                    if let Ok(res) = tokio::time::timeout(
                                        std::time::Duration::from_secs(2),
                                        &mut exit_rx,
                                    )
                                    .await
                                    {
                                        exit_status = res.ok();
                                    }
                                }
                                break;
                            }
                        }
                    }
                    res = &mut exit_rx => {
                        exit_status = res.ok();
                        // Give the reader a brief moment to flush final output.
                        let drain_until = tokio::time::Instant::now()
                            + std::time::Duration::from_millis(150);
                        while let Ok(Some(chunk)) =
                            tokio::time::timeout_at(drain_until, data_rx.recv()).await
                        {
                            events.terminal_data(&sid, &chunk);
                        }
                        break;
                    }
                }
            }
            let (reason, exit_code) = match exit_status {
                Some(Ok(status)) => {
                    let code = status.exit_code() as i32;
                    let reason = if let Some(sig) = status.signal() {
                        format!("本地 Shell 已终止（{sig}）")
                    } else {
                        format!("本地 Shell 已退出（退出码 {code}）")
                    };
                    (reason, Some(code))
                }
                Some(Err(e)) => (format!("等待本地 Shell 退出状态失败：{e}"), None),
                None => ("本地 Shell 已退出".to_string(), None),
            };
            manager.finish(&sid);
            events.terminal_exit(&sid, &reason, exit_code);
        });

        let entry = Arc::new(SessionEntry {
            kind: SessionKind::Local(LocalEntry {
                master,
                writer,
                killer: Mutex::new(killer),
            }),
            gate: gate_tx,
            started: AtomicBool::new(false),
            abort: Mutex::new(None),
        });
        let abort = task.abort_handle();
        self.insert(session_id.clone(), entry, abort);

        Ok(ConnectResponse {
            session_id,
            title,
            host_key_fingerprint: None,
        })
    }

    /// Releases the output gate for a session once the frontend terminal is ready.
    pub fn start(&self, session_id: &str) -> Result<(), AppError> {
        let entry = self.entry(session_id)?;
        if !entry.started.swap(true, Ordering::SeqCst) {
            let _ = entry.gate.send(true);
        }
        Ok(())
    }

    pub async fn send_input(&self, session_id: &str, data: String) -> Result<(), AppError> {
        let entry = self.entry(session_id)?;
        match &entry.kind {
            SessionKind::Ssh { writer, .. } => writer
                .data_bytes(data.into_bytes())
                .await
                .map_err(|e| AppError::new("SESSION_CLOSED", format!("发送输入失败：{e}"))),
            SessionKind::Local(local) => {
                let writer = Arc::clone(&local.writer);
                tokio::task::spawn_blocking(move || {
                    let mut guard = writer.lock().unwrap_or_else(|e| e.into_inner());
                    guard.write_all(data.as_bytes())?;
                    guard.flush()
                })
                .await
                .map_err(|e| AppError::new("PTY_ERROR", format!("写入终端失败：{e}")))?
                .map_err(|e| AppError::new("PTY_ERROR", format!("写入终端失败：{e}")))
            }
        }
    }

    pub async fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), AppError> {
        let entry = self.entry(session_id)?;
        match &entry.kind {
            SessionKind::Ssh { writer, .. } => writer
                .window_change(cols.max(1) as u32, rows.max(1) as u32, 0, 0)
                .await
                .map_err(|e| AppError::new("SESSION_CLOSED", format!("调整终端大小失败：{e}"))),
            SessionKind::Local(local) => {
                let master = Arc::clone(&local.master);
                tokio::task::spawn_blocking(move || {
                    let guard = master.lock().unwrap_or_else(|e| e.into_inner());
                    guard
                        .resize(portable_pty::PtySize {
                            rows: rows.max(1),
                            cols: cols.max(1),
                            pixel_width: 0,
                            pixel_height: 0,
                        })
                        .map_err(|e| {
                            AppError::new("PTY_ERROR", format!("调整终端大小失败：{e}"))
                        })
                })
                .await
                .map_err(|e| AppError::new("PTY_ERROR", format!("调整终端大小失败：{e}")))?
            }
        }
    }

    pub fn close(&self, session_id: &str) {
        let entry = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(session_id);
        if let Some(entry) = entry {
            if let Ok(guard) = entry.abort.lock() {
                if let Some(abort) = guard.as_ref() {
                    abort.abort();
                }
            }
            if let SessionKind::Local(local) = &entry.kind {
                if let Ok(mut killer) = local.killer.lock() {
                    let _ = killer.kill();
                }
            }
            // Dropping the entry closes the SSH connection / pty handles.
        }
    }

    /// Best-effort synchronous cleanup used when the application window is destroyed.
    pub fn close_all(&self) {
        let entries: Vec<Arc<SessionEntry>> = {
            let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            guard.drain().map(|(_, v)| v).collect()
        };
        for entry in entries {
            if let Ok(guard) = entry.abort.lock() {
                if let Some(abort) = guard.as_ref() {
                    abort.abort();
                }
            }
            if let SessionKind::Local(local) = &entry.kind {
                if let Ok(mut killer) = local.killer.lock() {
                    let _ = killer.kill();
                }
            }
        }
    }

    /// Returns the lazily-opened remote file backend for an SSH session. If the
    /// server does not offer the "sftp" subsystem, falls back to executing the
    /// OpenSSH sftp-server binary over an exec channel (the same SFTP protocol).
    pub async fn ssh_sftp(&self, session_id: &str) -> Result<SftpState, AppError> {
        let entry = self.entry(session_id)?;
        let SessionKind::Ssh { _handle, sftp, .. } = &entry.kind else {
            return Err(AppError::new(
                "NOT_SSH",
                "只有 SSH 会话支持 SFTP 文件管理",
            ));
        };
        let mut guard = sftp.lock().await;
        if let Some(existing) = guard.as_ref() {
            return Ok(existing.clone());
        }
        let state = open_sftp_backend(_handle).await?;
        *guard = Some(state.clone());
        Ok(state)
    }

    /// Runs a command via an SSH exec channel and returns its stdout.
    pub async fn ssh_exec(&self, session_id: &str, command: &str) -> Result<String, AppError> {
        let entry = self.entry(session_id)?;
        let SessionKind::Ssh { _handle, .. } = &entry.kind else {
            return Err(AppError::new(
                "MONITOR_ERROR",
                "只有 SSH 会话支持服务器状态监控",
            ));
        };
        let (stdout, stderr, exit_status) = exec_capture(_handle, command).await?;
        if stdout.is_empty() {
            let code = exit_status.unwrap_or(1);
            if code != 0 {
                let err = String::from_utf8_lossy(&stderr);
                return Err(AppError::new(
                    "MONITOR_ERROR",
                    format!(
                        "采集服务器状态失败（退出码 {code}）{}",
                        if err.trim().is_empty() {
                            String::new()
                        } else {
                            format!("：{}", err.trim())
                        }
                    ),
                ));
            }
        }
        Ok(String::from_utf8_lossy(&stdout).to_string())
    }

    pub fn active_count(&self) -> usize {
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .len()
    }

}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local::{detect_local_shells, spawn_local_shell};
    use tokio::sync::mpsc;

    struct RecordingEvents {
        data_tx: mpsc::UnboundedSender<(String, Vec<u8>)>,
        exit_tx: mpsc::UnboundedSender<(String, String, Option<i32>)>,
    }

    impl SessionEvents for RecordingEvents {
        fn terminal_data(&self, session_id: &str, data: &[u8]) {
            let _ = self.data_tx.send((session_id.to_string(), data.to_vec()));
        }
        fn terminal_exit(&self, session_id: &str, reason: &str, exit_code: Option<i32>) {
            let _ = self
                .exit_tx
                .send((session_id.to_string(), reason.to_string(), exit_code));
        }
    }

    #[tokio::test]
    async fn local_session_outputs_and_exits() {
        let shells = detect_local_shells();
        if shells.is_empty() {
            eprintln!("no local shell available; skipping");
            return;
        }
        let shell = shells
            .iter()
            .find(|s| s.id == "cmd")
            .cloned()
            .unwrap_or_else(|| shells[0].clone());
        eprintln!("testing local shell: id={} program={}", shell.id, shell.program);
        let local = spawn_local_shell(&shell, 100, 30).expect("spawn local shell");
        let (data_tx, mut data_rx) = mpsc::unbounded_channel();
        let (exit_tx, mut exit_rx) = mpsc::unbounded_channel();
        let events = Arc::new(RecordingEvents { data_tx, exit_tx });
        let manager = Arc::new(SessionManager::new(events));
        let resp = manager
            .connect_local(local, 100, 30, "test".into(), None)
            .await
            .expect("connect local");
        let sid = resp.session_id.clone();
        manager.start(&sid).unwrap();
        manager.resize(&sid, 120, 40).await.unwrap();
        // Use a command that works in both cmd and POSIX shells.
        manager
            .send_input(&sid, "echo RUSTSHELL_TEST_MARKER\r".to_string())
            .await
            .unwrap();

        let mut collected = Vec::new();
        let mut found = false;
        let mut answered_dsr = false;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(15);
        loop {
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            if remaining.is_zero() {
                break;
            }
            match tokio::time::timeout(remaining, data_rx.recv()).await {
                Ok(Some((id, data))) => {
                    assert_eq!(id, sid);
                    collected.extend_from_slice(&data);
                    let text = String::from_utf8_lossy(&collected);
                    // A real terminal (xterm.js) answers cursor-position queries; emulate that here.
                    if !answered_dsr && text.contains("\u{1b}[6n") {
                        answered_dsr = true;
                        let _ = manager.send_input(&sid, "\u{1b}[1;1R".to_string()).await;
                    }
                    if text.contains("RUSTSHELL_TEST_MARKER") {
                        found = true;
                        break;
                    }
                }
                _ => break,
            }
        }
        assert!(
            found,
            "expected marker in pty output, got: {:?}",
            String::from_utf8_lossy(&collected)
        );

        // Ask the shell to exit (works for cmd and bash-like shells).
        let exit_cmd = if shell.id == "cmd" { "exit\r" } else { "exit\r" };
        let _ = manager.send_input(&sid, exit_cmd.to_string()).await;
        let exit_event = tokio::time::timeout(std::time::Duration::from_secs(10), exit_rx.recv()).await;
        assert!(matches!(exit_event, Ok(Some(_))), "expected exit event");
        // Entry should be removed by the task on natural exit.
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        assert_eq!(manager.active_count(), 0);
    }
}