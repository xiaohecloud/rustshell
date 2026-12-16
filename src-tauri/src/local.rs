use crate::models::{AppError, LocalShell};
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

pub fn spawn_local_shell(
    shell: &LocalShell,
    cols: u16,
    rows: u16,
) -> Result<LocalSession, AppError> {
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
        master: Arc::new(Mutex::new(pair.master)),
        writer: Arc::new(Mutex::new(writer)),
        killer,
        data_rx,
        exit_rx,
    })
}
