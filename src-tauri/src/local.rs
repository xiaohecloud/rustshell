use crate::models::{AppError, LocalShell, LocalSshRequest};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::sync::{mpsc, oneshot};

/// Finds an executable in PATH, trying each candidate name in order.
pub fn find_in_path(names: &[&str]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

#[cfg(windows)]
fn find_git_bash() -> Option<PathBuf> {
    if let Some(p) = find_in_path(&["bash.exe"]) {
        return Some(p);
    }
    for base in [
        r"C:\Program Files\Git\bin\bash.exe",
        r"C:\Program Files (x86)\Git\bin\bash.exe",
    ] {
        let p = PathBuf::from(base);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub fn detect_local_shells() -> Vec<LocalShell> {
    let mut shells = Vec::new();
    #[cfg(windows)]
    {
        if let Some(program) = find_in_path(&["pwsh.exe", "pwsh"]) {
            shells.push(LocalShell {
                id: "pwsh".into(),
                label: "PowerShell 7".into(),
                program: program.to_string_lossy().to_string(),
                args: vec!["-NoLogo".into()],
                description: "现代化的跨平台 PowerShell".into(),
            });
        }
        if let Some(program) = find_in_path(&["powershell.exe", "powershell"]) {
            shells.push(LocalShell {
                id: "powershell".into(),
                label: "Windows PowerShell".into(),
                program: program.to_string_lossy().to_string(),
                args: vec!["-NoLogo".into()],
                description: "Windows 自带 PowerShell".into(),
            });
        }
        if let Some(program) = find_in_path(&["cmd.exe", "cmd"]) {
            shells.push(LocalShell {
                id: "cmd".into(),
                label: "命令提示符 (CMD)".into(),
                program: program.to_string_lossy().to_string(),
                args: vec![],
                description: "Windows 命令提示符".into(),
            });
        }
        if let Some(program) = find_git_bash() {
            shells.push(LocalShell {
                id: "bash".into(),
                label: "Git Bash".into(),
                program: program.to_string_lossy().to_string(),
                args: vec!["--login".into(), "-i".into()],
                description: "Git for Windows 附带的 Bash".into(),
            });
        }
    }
    #[cfg(not(windows))]
    {
        let env_shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty());
        let candidates: Vec<(&str, &str, Vec<String>)> = vec![
            ("bash", "Bash", vec!["-l".into()]),
            ("zsh", "Zsh", vec!["-l".into()]),
            ("sh", "POSIX Shell", vec![]),
        ];
        for (id, label, args) in candidates {
            let program = env_shell
                .as_ref()
                .filter(|s| s.ends_with(id))
                .cloned()
                .or_else(|| {
                    let p = format!("/bin/{id}");
                    if std::path::Path::new(&p).is_file() {
                        Some(p)
                    } else {
                        None
                    }
                });
            if let Some(program) = program {
                shells.push(LocalShell {
                    id: id.into(),
                    label: label.into(),
                    program,
                    args,
                    description: format!("本地 {label} 终端"),
                });
            }
        }
        if shells.is_empty() {
            if let Some(program) = env_shell {
                shells.push(LocalShell {
                    id: "default".into(),
                    label: "本地 Shell".into(),
                    program,
                    args: vec![],
                    description: "系统默认 Shell".into(),
                });
            }
        }
    }
    shells
}

pub fn resolve_shell(registry: &[LocalShell], id: Option<&str>) -> Result<LocalShell, AppError> {
    let requested = id.map(str::trim).filter(|s| !s.is_empty());
    if let Some(req) = requested {
        if let Some(found) = registry.iter().find(|s| s.id == req) {
            return Ok(found.clone());
        }
        // Custom executable path stored as the localShell value.
        let path = PathBuf::from(req);
        if path.is_file() {
            return Ok(LocalShell {
                id: "custom".into(),
                label: path
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| "自定义 Shell".into()),
                program: path.to_string_lossy().to_string(),
                args: vec![],
                description: "自定义可执行文件".into(),
            });
        }
        return Err(AppError::new(
            "SHELL_NOT_FOUND",
            format!("找不到本地 Shell：{req}"),
        ));
    }
    registry
        .first()
        .cloned()
        .ok_or_else(|| AppError::new("SHELL_NOT_FOUND", "没有可用的本地 Shell"))
}

pub struct LocalSession {
    /// Session id allocated before spawning so the generated ssh shim can tag
    /// requests with the owning tab.
    pub session_id: String,
    pub master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pub killer: Box<dyn ChildKiller + Send + Sync>,
    pub data_rx: mpsc::UnboundedReceiver<Vec<u8>>,
    pub exit_rx: oneshot::Receiver<std::io::Result<portable_pty::ExitStatus>>,
}

impl LocalSession {
    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), AppError> {
        let master = self
            .master
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        master
            .resize(PtySize {
                rows: rows.max(1),
                cols: cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::new("PTY_ERROR", format!("调整终端大小失败：{e}")))
    }
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME").map(PathBuf::from)
    }
}

#[cfg(windows)]
const SSH_SHIM_PS1: &str = r#"$ErrorActionPreference = 'Stop'
$rawArgs = @($args)
function Test-SimpleSshArgs {
    param([string[]]$items)
    if ($null -eq $items -or $items.Count -lt 1) { return $false }
    $target = $null
    for ($i = 0; $i -lt $items.Count; $i++) {
        $token = [string]$items[$i]
        if ([string]::IsNullOrWhiteSpace($token)) { return $false }
        if ($token -match '\s') { return $false }
        if ($token -eq '-p' -or $token -eq '-l') {
            if ($i + 1 -ge $items.Count) { return $false }
            $value = [string]$items[$i + 1]
            $i++
            if ([string]::IsNullOrWhiteSpace($value) -or $value -match '\s') { return $false }
            if ($token -eq '-p') {
                if ($value -notmatch '^\d{1,5}$') { return $false }
                $port = [int]$value
                if ($port -lt 1 -or $port -gt 65535) { return $false }
            }
            continue
        }
        if ($token -match '^-p\d{1,5}$') {
            $port = [int]$token.Substring(2)
            if ($port -lt 1 -or $port -gt 65535) { return $false }
            continue
        }
        if ($token -match '^-l.+') {
            continue
        }
        if ($token.StartsWith('-')) { return $false }
        if ($null -ne $target) { return $false }
        $target = $token
    }
    return ($null -ne $target)
}
if (Test-SimpleSshArgs $rawArgs) {
    $line = 'ssh ' + ($rawArgs -join ' ')
    $requestDir = $env:RUSTSHELL_SSH_REQUESTS
    $sessionId = $env:RUSTSHELL_SESSION_ID
    if (-not [string]::IsNullOrWhiteSpace($requestDir) -and -not [string]::IsNullOrWhiteSpace($sessionId)) {
        try {
            New-Item -ItemType Directory -Force -Path $requestDir | Out-Null
            $fileName = $sessionId + '~' + [Guid]::NewGuid().ToString('N') + '.txt'
            $requestPath = Join-Path $requestDir $fileName
            [IO.File]::WriteAllText($requestPath, $line, (New-Object Text.UTF8Encoding($false)))
            exit 0
        } catch {
            # Fall through to the system ssh client if the app handshake fails.
        }
    }
}
$sshExe = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'
if (-not (Test-Path -LiteralPath $sshExe)) {
    $candidate = Get-Command ssh.exe -CommandType Application -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike ($PSScriptRoot + '*') } | Select-Object -First 1
    if ($candidate) { $sshExe = $candidate.Source }
}
if (-not (Test-Path -LiteralPath $sshExe)) {
    [Console]::Error.WriteLine('ssh: system ssh.exe not found')
    exit 1
}
& $sshExe @rawArgs
exit $LASTEXITCODE
"#;

#[cfg(windows)]
const SSH_SHIM_CMD: &str = r#"@echo off
setlocal
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS%" set "PS=powershell.exe"
"%PS%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0ssh-shim.ps1" %*
exit /b %ERRORLEVEL%
"#;

#[cfg(windows)]
fn shell_uses_ssh_shim(program: &str) -> bool {
    let base = std::path::Path::new(program)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(base.as_str(), "powershell.exe" | "pwsh.exe" | "cmd.exe")
}

/// Writes the local "ssh" shim used by PowerShell / CMD sessions. Only the ssh
/// command resolves through this wrapper; every other command runs in the real
/// shell as usual. Supported simple ssh invocations are reported to the RustShell
/// UI through a private terminal escape marker, while everything else is handed
/// to the system ssh.exe by the wrapper itself.
#[cfg(windows)]
fn ensure_ssh_shim() -> Option<PathBuf> {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(home_dir)?;
    let dir = base.join("com.rustshell.desktop").join("ssh-shim");
    std::fs::create_dir_all(&dir).ok()?;
    std::fs::write(dir.join("ssh-shim.ps1"), SSH_SHIM_PS1).ok()?;
    let cmd_content = SSH_SHIM_CMD.replace("\r\n", "\n").replace('\n', "\r\n");
    std::fs::write(dir.join("ssh.cmd"), cmd_content).ok()?;
    Some(dir)
}

/// Directory where the PowerShell/CMD shim drops "ssh" requests for the app.
pub fn ssh_requests_dir() -> Option<PathBuf> {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(home_dir)?;
    Some(base.join("com.rustshell.desktop").join("ssh-requests"))
}

fn take_requests_from_dir(dir: &std::path::Path) -> Vec<LocalSshRequest> {
    let mut requests = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return requests;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("txt") {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let Some((session_id, _)) = name.split_once('~') else {
            let _ = std::fs::remove_file(&path);
            continue;
        };
        let command = std::fs::read_to_string(&path).unwrap_or_default();
        let _ = std::fs::remove_file(&path);
        let command = command.trim().to_string();
        if !session_id.is_empty() && !command.is_empty() {
            requests.push(LocalSshRequest {
                session_id: session_id.to_string(),
                command,
            });
        }
    }
    requests
}

/// Drains pending local-shell ssh requests. Files are deleted as they are read.
pub fn take_local_ssh_requests() -> Vec<LocalSshRequest> {
    match ssh_requests_dir() {
        Some(dir) => take_requests_from_dir(&dir),
        None => Vec::new(),
    }
}

pub fn spawn_local_shell(
    shell: &LocalShell,
    cols: u16,
    rows: u16,
) -> Result<LocalSession, AppError> {
    let session_id = format!("local-{}", uuid::Uuid::new_v4().simple());
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| AppError::new("PTY_ERROR", format!("创建伪终端失败：{e}")))?;

    let mut cmd = CommandBuilder::new(&shell.program);
    for arg in &shell.args {
        cmd.arg(arg);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "RustShell");
    #[cfg(windows)]
    if shell_uses_ssh_shim(&shell.program) {
        if let Some(shim_dir) = ensure_ssh_shim() {
            let mut paths = vec![shim_dir];
            if let Some(existing) = std::env::var_os("PATH") {
                paths.extend(std::env::split_paths(&existing));
            }
            if let Ok(joined) = std::env::join_paths(paths) {
                cmd.env("PATH", joined);
            }
            cmd.env("RUSTSHELL_SESSION_ID", &session_id);
            if let Some(requests_dir) = ssh_requests_dir() {
                let _ = std::fs::create_dir_all(&requests_dir);
                cmd.env("RUSTSHELL_SSH_REQUESTS", requests_dir);
            }
        }
    }
    if let Some(home) = home_dir().filter(|p| p.is_dir()) {
        cmd.cwd(home);
    }

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| AppError::new("SHELL_NOT_FOUND", format!("无法启动本地 Shell（{}）：{e}", shell.program)))?;
    drop(pair.slave);

    let killer = child.clone_killer();
    let (data_tx, data_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let (exit_tx, exit_rx) = oneshot::channel::<std::io::Result<portable_pty::ExitStatus>>();

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| AppError::new("PTY_ERROR", format!("读取伪终端失败：{e}")))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| AppError::new("PTY_ERROR", format!("写入伪终端失败：{e}")))?;

    // Blocking reader thread: forwards raw pty bytes into the async task.
    std::thread::spawn(move || {
        let mut buf = [0u8; 16384];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if data_tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });

    // Wait for the child process without holding up the async runtime or kill path.
    std::thread::spawn(move || {
        let status = child.wait();
        let _ = exit_tx.send(status);
    });

    Ok(LocalSession {
        session_id,
        master: Arc::new(Mutex::new(pair.master)),
        writer: Arc::new(Mutex::new(writer)),
        killer,
        data_rx,
        exit_rx,
    })
}

#[cfg(all(test, windows))]
mod ssh_shim_tests {
    use super::*;

    #[test]
    fn detects_shells_using_ssh_shim() {
        assert!(shell_uses_ssh_shim(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"));
        assert!(shell_uses_ssh_shim(r"C:\Program Files\PowerShell\7\pwsh.exe"));
        assert!(shell_uses_ssh_shim(r"C:\Windows\System32\cmd.exe"));
        assert!(!shell_uses_ssh_shim(r"C:\Program Files\Git\bin\bash.exe"));
        assert!(!shell_uses_ssh_shim(r"C:\tools\custom-shell.exe"));
    }

    #[test]
    fn ssh_shim_scripts_request_and_fallback() {
        assert!(SSH_SHIM_PS1.contains("RUSTSHELL_SSH_REQUESTS"));
        assert!(SSH_SHIM_PS1.contains("RUSTSHELL_SESSION_ID"));
        assert!(SSH_SHIM_PS1.contains("WriteAllText"));
        assert!(SSH_SHIM_PS1.contains("System32\\OpenSSH\\ssh.exe"));
        assert!(SSH_SHIM_PS1.contains("Test-SimpleSshArgs"));
        assert!(SSH_SHIM_CMD.contains("ssh-shim.ps1"));
        assert!(SSH_SHIM_CMD.contains("powershell.exe"));
    }

    #[test]
    fn drains_ssh_requests_and_ignores_bad_files() {
        let dir = std::env::temp_dir().join(format!("rustshell-ssh-req-test-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).expect("create test dir");
        std::fs::write(dir.join("local-abc~deadbeef.txt"), "ssh root@example.test").expect("write request");
        std::fs::write(dir.join("badfile.txt"), "ssh ignored").expect("write bad request");
        std::fs::write(dir.join("local-abc~empty.txt"), "  ").expect("write empty request");
        let requests = take_requests_from_dir(&dir);
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].session_id, "local-abc");
        assert_eq!(requests[0].command, "ssh root@example.test");
        assert!(std::fs::read_dir(&dir).expect("read dir").next().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
