use serde::{Deserialize, Serialize};
use std::fmt;

/// Error returned to the frontend. Serialized as { code, message }.
#[derive(Debug, Clone, Serialize)]
pub struct AppError {
    pub code: String,
    pub message: String,
}

impl AppError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("INTERNAL", message)
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for AppError {}

impl From<std::io::Error> for AppError {
    fn from(value: std::io::Error) -> Self {
        Self::new("IO", format!("文件操作失败：{value}"))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(value: serde_json::Error) -> Self {
        Self::new("STORAGE", format!("数据解析失败：{value}"))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSshRequest {
    pub session_id: String,
    pub command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalShell {
    pub id: String,
    pub label: String,
    pub program: String,
    pub args: Vec<String>,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub username: String,
    pub home_dir: String,
    pub data_dir: String,
    pub is_windows: bool,
    pub local_shells: Vec<LocalShell>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StoredProfile {
    pub id: String,
    pub name: String,
    /// "ssh" or "local"
    pub kind: String,
    pub group: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    /// "password" or "key"
    pub auth_method: String,
    pub private_key_path: Option<String>,
    pub local_shell: Option<String>,
    pub remember_password: bool,
    pub initial_command: Option<String>,
    pub password_enc: Option<String>,
    pub passphrase_enc: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileView {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub group: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: String,
    pub private_key_path: Option<String>,
    pub local_shell: Option<String>,
    pub remember_password: bool,
    pub initial_command: Option<String>,
    pub has_password: bool,
    pub has_passphrase: bool,
    pub created_at: String,
    pub updated_at: String,
}

impl ProfileView {
    pub fn from_stored(p: &StoredProfile) -> Self {
        Self {
            id: p.id.clone(),
            name: p.name.clone(),
            kind: p.kind.clone(),
            group: p.group.clone(),
            host: p.host.clone(),
            port: p.port,
            username: p.username.clone(),
            auth_method: p.auth_method.clone(),
            private_key_path: p.private_key_path.clone(),
            local_shell: p.local_shell.clone(),
            remember_password: p.remember_password,
            initial_command: p.initial_command.clone(),
            has_password: p.remember_password && p.password_enc.is_some(),
            has_passphrase: p.remember_password && p.passphrase_enc.is_some(),
            created_at: p.created_at.clone(),
            updated_at: p.updated_at.clone(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInput {
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub auth_method: Option<String>,
    #[serde(default)]
    pub private_key_path: Option<String>,
    #[serde(default)]
    pub local_shell: Option<String>,
    #[serde(default)]
    pub remember_password: bool,
    #[serde(default)]
    pub initial_command: Option<String>,
    /// Plain-text password; None/empty keeps the existing stored value.
    #[serde(default)]
    pub password: Option<String>,
    /// Plain-text key passphrase; None/empty keeps the existing stored value.
    #[serde(default)]
    pub passphrase: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyInfo {
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
    /// "known" | "new" | "changed"
    pub status: String,
    pub known_fingerprint: Option<String>,
    pub known_key_type: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConnectRequest {
    pub profile_id: Option<String>,
    /// When using default session properties, identifies the named configuration and
    /// the specific authentication attempt whose saved credentials may be used.
    #[serde(default)]
    pub default_config_id: Option<String>,
    #[serde(default)]
    pub default_attempt_id: Option<String>,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub auth_method: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub private_key_path: Option<String>,
    #[serde(default)]
    pub passphrase: Option<String>,
    #[serde(default)]
    pub trust_fingerprint: Option<String>,
    #[serde(default)]
    pub cols: Option<u16>,
    #[serde(default)]
    pub rows: Option<u16>,
    #[serde(default)]
    pub local_shell: Option<String>,
    #[serde(default)]
    pub initial_command: Option<String>,
    /// Resolved ProxyJump chain from ~/.ssh/config (hop 1 first).
    #[serde(default)]
    pub proxy_jump: Vec<ProxyHop>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyHop {
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub identity_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSshTarget {
    pub matched: bool,
    pub original_host: String,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub identity_files: Vec<String>,
    pub proxy_jump: Vec<ProxyHop>,
    pub config_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigHostView {
    pub pattern: String,
    pub summary: String,
    pub connectable: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigMatchView {
    pub rule: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigInfo {
    pub path: String,
    pub exists: bool,
    pub hosts: Vec<SshConfigHostView>,
    pub matches: Vec<SshConfigMatchView>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectResponse {
    pub session_id: String,
    pub title: String,
    pub host_key_fingerprint: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalDataEvent {
    pub session_id: String,
    /// Base64 encoded raw bytes from the pty / ssh channel.
    pub data: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExitEvent {
    pub session_id: String,
    pub reason: String,
    pub exit_code: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    /// Unix timestamp in seconds, if provided by the server.
    pub modified: Option<i64>,
    pub permissions: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpListing {
    pub path: String,
    pub entries: Vec<SftpEntry>,
    /// "subsystem" for the normal SFTP subsystem, "exec" when the sftp-server
    /// binary had to be launched through an SSH exec channel.
    #[serde(default)]
    pub mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpTransferResult {
    pub name: String,
    pub local_path: String,
    pub remote_path: String,
    pub bytes: u64,
    pub ok: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpTextFile {
    pub path: String,
    pub content: String,
    pub size: u64,
    pub modified: Option<i64>,
    /// "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be"
    pub encoding: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpWriteResult {
    pub path: String,
    pub bytes: u64,
    pub modified: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorCpu {
    pub usage_percent: f32,
    pub cores: u32,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorMemory {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub swap_total_bytes: u64,
    pub swap_used_bytes: u64,
    pub used_percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorDisk {
    pub mount: String,
    pub filesystem: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub used_percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorNetwork {
    pub rx_bytes: u64,
    pub tx_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorProcess {
    pub pid: u32,
    pub name: String,
    pub cpu_percent: f32,
    pub mem_percent: f32,
    pub rss_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorSnapshot {
    pub timestamp: u64,
    pub hostname: Option<String>,
    pub uptime_seconds: Option<f64>,
    pub load_avg: Option<Vec<f64>>,
    pub cpu: MonitorCpu,
    pub memory: MonitorMemory,
    pub disks: Vec<MonitorDisk>,
    pub network: MonitorNetwork,
    pub processes: Vec<MonitorProcess>,
}
/// One authentication attempt inside a default configuration. Each attempt carries its
/// own username and either a password or a private key (with optional passphrase).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StoredSessionDefaultsAttempt {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub username: String,
    /// "password" or "key"
    #[serde(default)]
    pub auth_method: String,
    #[serde(default)]
    pub private_key_path: Option<String>,
    #[serde(default)]
    pub password_enc: Option<String>,
    #[serde(default)]
    pub passphrase_enc: Option<String>,
}

/// One named configuration under the global "default session properties" list.
/// It holds an ordered list of authentication attempts; secrets are stored encrypted.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StoredSessionDefaultsProfile {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub attempts: Vec<StoredSessionDefaultsAttempt>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSessionDefaultsState {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub active_id: Option<String>,
    #[serde(default)]
    pub profiles: Vec<StoredSessionDefaultsProfile>,
}

impl Default for StoredSessionDefaultsState {
    fn default() -> Self {
        Self {
            enabled: true,
            active_id: None,
            profiles: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDefaultsAttemptView {
    pub id: String,
    pub username: String,
    pub auth_method: String,
    pub private_key_path: Option<String>,
    pub has_password: bool,
    pub has_passphrase: bool,
}

impl SessionDefaultsAttemptView {
    pub fn from_stored(a: &StoredSessionDefaultsAttempt) -> Self {
        let is_key = a.auth_method == "key";
        Self {
            id: a.id.clone(),
            username: a.username.clone(),
            auth_method: if is_key { "key".to_string() } else { "password".to_string() },
            private_key_path: a.private_key_path.clone(),
            has_password: !is_key && a.password_enc.is_some(),
            has_passphrase: is_key && a.passphrase_enc.is_some(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDefaultsProfileView {
    pub id: String,
    pub name: String,
    pub port: u16,
    pub attempts: Vec<SessionDefaultsAttemptView>,
}

impl SessionDefaultsProfileView {
    pub fn from_stored(p: &StoredSessionDefaultsProfile) -> Self {
        Self {
            id: p.id.clone(),
            name: p.name.clone(),
            port: if p.port == 0 { 22 } else { p.port },
            attempts: p.attempts.iter().map(SessionDefaultsAttemptView::from_stored).collect(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDefaultsStateView {
    pub enabled: bool,
    pub active_id: Option<String>,
    pub profiles: Vec<SessionDefaultsProfileView>,
}

impl SessionDefaultsStateView {
    pub fn from_stored(state: &StoredSessionDefaultsState) -> Self {
        Self {
            enabled: state.enabled,
            active_id: state.active_id.clone(),
            profiles: state
                .profiles
                .iter()
                .map(SessionDefaultsProfileView::from_stored)
                .collect(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionDefaultsAttemptInput {
    /// Existing attempt id when editing; omit/null for a newly added attempt.
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub auth_method: Option<String>,
    #[serde(default)]
    pub private_key_path: Option<String>,
    #[serde(default)]
    pub remember_password: bool,
    #[serde(default)]
    pub remember_passphrase: bool,
    /// Plain-text password; None/empty keeps the existing stored value when remember is on.
    #[serde(default)]
    pub password: Option<String>,
    /// Plain-text key passphrase; None/empty keeps the existing stored value when remember is on.
    #[serde(default)]
    pub passphrase: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionDefaultsProfileInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub port: Option<u16>,
    /// Ordered authentication attempts; tried one after another when connecting.
    #[serde(default)]
    pub attempts: Vec<SessionDefaultsAttemptInput>,
}
