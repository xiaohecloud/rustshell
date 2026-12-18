mod local;
mod models;
mod monitor;
mod sessions;
mod sftp;
mod ssh;
mod ssh_config;
#[cfg(test)]
mod ssh_tests;
mod store;

use crate::local::spawn_local_shell;
use crate::models::*;
use crate::sessions::{AppEvents, SessionManager};
use crate::ssh::SshConnectParams;
use crate::store::{normalize_host, Store};
use std::sync::Arc;
use tauri::{Manager, State};

pub struct AppState {
    pub store: Arc<Store>,
    pub sessions: Arc<SessionManager>,
    pub info: AppInfo,
    pub local_shells: Vec<LocalShell>,
}

fn env_username() -> String {
    #[cfg(windows)]
    {
        std::env::var("USERNAME")
            .or_else(|_| std::env::var("USER"))
            .unwrap_or_else(|_| "user".to_string())
    }
    #[cfg(not(windows))]
    {
        std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .unwrap_or_else(|_| "user".to_string())
    }
}

fn env_home_dir() -> String {
    #[cfg(windows)]
    {
        std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .unwrap_or_default()
    }
    #[cfg(not(windows))]
    {
        std::env::var("HOME").unwrap_or_default()
    }
}

fn build_app_info(store: &Store) -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        username: env_username(),
        home_dir: env_home_dir(),
        data_dir: store.data_dir().to_string_lossy().to_string(),
        is_windows: cfg!(windows),
        local_shells: local::detect_local_shells(),
    }
}

fn non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[tauri::command]
fn get_app_info(state: State<'_, AppState>) -> AppInfo {
    state.info.clone()
}

#[tauri::command]
fn list_profiles(state: State<'_, AppState>) -> Result<Vec<ProfileView>, AppError> {
    Ok(state.store.list_profiles())
}

#[tauri::command]
fn save_profile(mut input: ProfileInput, state: State<'_, AppState>) -> Result<ProfileView, AppError> {
    let is_local = input.kind.trim() == "local";
    if is_local && non_empty(input.local_shell.as_deref()).is_none() {
        input.local_shell = state.local_shells.first().map(|s| s.id.clone());
    }
    state.store.save_profile(input)
}

#[tauri::command]
fn delete_profile(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    state.store.delete_profile(&id)
}

#[tauri::command]
fn get_session_defaults(state: State<'_, AppState>) -> SessionDefaultsStateView {
    state.store.get_session_defaults()
}

#[tauri::command]
fn save_session_defaults_profile(
    input: SessionDefaultsProfileInput,
    state: State<'_, AppState>,
) -> Result<SessionDefaultsStateView, AppError> {
    state.store.save_session_defaults_profile(input)
}

#[tauri::command]
fn delete_session_defaults_profile(
    id: String,
    state: State<'_, AppState>,
) -> Result<SessionDefaultsStateView, AppError> {
    state.store.delete_session_defaults_profile(&id)
}

#[tauri::command]
fn set_session_defaults_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<SessionDefaultsStateView, AppError> {
    state.store.set_session_defaults_enabled(enabled)
}

#[tauri::command]
fn set_active_session_defaults(
    id: String,
    state: State<'_, AppState>,
) -> Result<SessionDefaultsStateView, AppError> {
    state.store.set_active_session_defaults(&id)
}

#[tauri::command]
fn take_local_ssh_requests() -> Vec<LocalSshRequest> {
    local::take_local_ssh_requests()
}

#[tauri::command]
async fn probe_host(
    host: String,
    port: u16,
    proxy_jump: Option<Vec<ProxyHop>>,
    state: State<'_, AppState>,
) -> Result<HostKeyInfo, AppError> {
    let store = Arc::clone(&state.store);
    let key = ssh::probe_host_key(&host, port, &proxy_jump.unwrap_or_default()).await?;
    Ok(store.host_key_info(&host, port, &key.key_type, &key.fingerprint))
}

#[tauri::command]
fn get_ssh_config_info() -> SshConfigInfo {
    ssh_config::config_info()
}

#[tauri::command]
fn resolve_ssh_target(
    host: String,
    username: Option<String>,
    port: Option<u16>,
) -> Result<OpenSshTarget, AppError> {
    ssh_config::resolve_target(&host, username.as_deref(), port)
}

#[tauri::command]
async fn connect_session(
    req: ConnectRequest,
    state: State<'_, AppState>,
) -> Result<ConnectResponse, AppError> {
    let store = Arc::clone(&state.store);
    let sessions = Arc::clone(&state.sessions);
    let local_shells = state.local_shells.clone();

    let profile = req
        .profile_id
        .as_deref()
        .and_then(|id| store.get_profile(id));
    let kind = {
        let k = req.kind.trim();
        if k.is_empty() {
            profile
                .as_ref()
                .map(|p| p.kind.as_str())
                .unwrap_or("ssh")
        } else {
            k
        }
    };
    let cols = req.cols.unwrap_or(120).clamp(2, 500);
    let rows = req.rows.unwrap_or(36).clamp(1, 200);
    let initial_command = non_empty(req.initial_command.as_deref());
    let profile_name = profile
        .as_ref()
        .map(|p| p.name.clone())
        .filter(|s| !s.is_empty());

    match kind {
        "local" => {
            let shell_id = non_empty(req.local_shell.as_deref())
                .or_else(|| profile.as_ref().and_then(|p| p.local_shell.clone()));
            let shell = local::resolve_shell(&local_shells, shell_id.as_deref())?;
            let title = non_empty(req.name.as_deref())
                .or(profile_name)
                .unwrap_or_else(|| shell.label.clone());
            let local = spawn_local_shell(&shell, cols, rows)?;
            sessions
                .connect_local(local, cols, rows, title, initial_command)
                .await
        }
        "ssh" => {
            let host = non_empty(req.host.as_deref())
                .or_else(|| profile.as_ref().map(|p| p.host.clone()))
                .ok_or_else(|| AppError::new("VALIDATION", "请输入主机地址"))?;
            let host = normalize_host(&host);
            let port = req
                .port
                .or_else(|| profile.as_ref().map(|p| p.port).filter(|p| *p != 0))
                .unwrap_or(22);
            let username = non_empty(req.username.as_deref())
                .or_else(|| profile.as_ref().map(|p| p.username.clone()))
                .ok_or_else(|| AppError::new("VALIDATION", "请输入用户名"))?;
            let auth_method = non_empty(req.auth_method.as_deref())
                .or_else(|| profile.as_ref().map(|p| p.auth_method.clone()).filter(|s| !s.is_empty()))
                .unwrap_or_else(|| "password".to_string());
            let private_key_path = non_empty(req.private_key_path.as_deref())
                .or_else(|| profile.as_ref().and_then(|p| p.private_key_path.clone()));

            // Credentials for one authentication attempt can come from:
            //   1. the explicit request (e.g. typed into a prompt for this attempt),
            //   2. the saved session profile,
            //   3. the referenced attempt of a named default configuration (only while the
            //      master switch is on; password attempts require the same username, key
            //      attempts require the same private key path so a username like
            //      "user@host" can still reuse the key's saved passphrase).
            let selected_attempt = match (
                non_empty(req.default_config_id.as_deref()),
                non_empty(req.default_attempt_id.as_deref()),
            ) {
                (Some(config_id), Some(attempt_id)) => store.find_default_attempt_for_connect(
                    &config_id,
                    &attempt_id,
                    &username,
                    &auth_method,
                    private_key_path.as_deref(),
                ),
                _ => None,
            };
            let saved_password = profile
                .as_ref()
                .and_then(|p| store.saved_password(&p.id));
            let saved_passphrase = profile
                .as_ref()
                .and_then(|p| store.saved_passphrase(&p.id));
            let default_password = selected_attempt
                .as_ref()
                .and_then(|a| store.decrypt_attempt_password(a));
            let default_passphrase = selected_attempt
                .as_ref()
                .and_then(|a| store.decrypt_attempt_passphrase(a));
            let password = non_empty(req.password.as_deref())
                .or(saved_password)
                .or(default_password);
            let passphrase = non_empty(req.passphrase.as_deref())
                .or(saved_passphrase)
                .or(default_passphrase);

            if auth_method == "password" && password.is_none() {
                return Err(AppError::new(
                    "AUTH_REQUIRED",
                    "该会话未保存密码，请输入登录密码",
                ));
            }
            let known = store.known_host(&host, port);
            let trust_fingerprint = non_empty(req.trust_fingerprint.as_deref());
            let title = non_empty(req.name.as_deref())
                .or(profile_name)
                .unwrap_or_else(|| format!("{username}@{host}"));

            let params = SshConnectParams {
                host: host.clone(),
                port,
                username,
                auth_method,
                password,
                private_key_path,
                passphrase,
                cols,
                rows,
                trust_fingerprint,
                known_fingerprint: known.map(|k| k.fingerprint),
                proxy_jump: req.proxy_jump.clone(),
            };
            let outcome = sessions.connect_ssh(params, title, initial_command).await?;
            // Remember the host key only after a fully successful connection.
            let _ = store.upsert_known_host(
                &host,
                port,
                &outcome.server_key.key_type,
                &outcome.server_key.fingerprint,
            );
            Ok(outcome.response)
        }
        other => Err(AppError::new(
            "VALIDATION",
            format!("不支持的会话类型：{other}"),
        )),
    }
}

#[tauri::command]
fn start_session(session_id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    state.sessions.start(&session_id)
}

#[tauri::command]
async fn send_input(
    session_id: String,
    data: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let sessions = Arc::clone(&state.sessions);
    sessions.send_input(&session_id, data).await
}

#[tauri::command]
async fn resize_session(
    session_id: String,
    cols: u16,
    rows: u16,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let sessions = Arc::clone(&state.sessions);
    sessions.resize(&session_id, cols, rows).await
}

#[tauri::command]
fn close_session(session_id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    state.sessions.close(&session_id);
    Ok(())
}

#[tauri::command]
async fn sftp_list(
    session_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<SftpListing, AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    let mut listing = sftp::list_dir(&remote.session, &path).await?;
    listing.mode = Some(remote.mode.as_str().to_string());
    Ok(listing)
}

#[tauri::command]
async fn sftp_mkdir(
    session_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    sftp::make_dir(&remote.session, &path).await
}

#[tauri::command]
async fn sftp_rename(
    session_id: String,
    old_path: String,
    new_path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    sftp::rename(&remote.session, &old_path, &new_path).await
}

#[tauri::command]
async fn sftp_create_file(
    session_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    sftp::create_file(&remote.session, &path).await
}

#[tauri::command]
async fn sftp_delete(
    session_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    sftp::delete_path(&remote.session, &path).await
}

#[tauri::command]
async fn sftp_upload(
    session_id: String,
    local_paths: Vec<String>,
    remote_dir: String,
    state: State<'_, AppState>,
) -> Result<Vec<SftpTransferResult>, AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    Ok(sftp::upload_paths(&remote.session, local_paths, &remote_dir).await)
}

#[tauri::command]
async fn sftp_download(
    session_id: String,
    remote_path: String,
    local_path: String,
    state: State<'_, AppState>,
) -> Result<u64, AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    sftp::download_path(&remote.session, &remote_path, &local_path).await
}

#[tauri::command]
async fn sftp_read_text(
    session_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<SftpTextFile, AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    sftp::read_text_file(&remote.session, &path, sftp::MAX_EDITABLE_FILE_BYTES).await
}

#[tauri::command]
async fn sftp_write_text(
    session_id: String,
    path: String,
    content: String,
    encoding: String,
    state: State<'_, AppState>,
) -> Result<SftpWriteResult, AppError> {
    let sessions = Arc::clone(&state.sessions);
    let remote = sessions.ssh_sftp(&session_id).await?;
    sftp::write_text_file(&remote.session, &path, &content, &encoding).await
}

#[tauri::command]
async fn get_ssh_home_dir(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let sessions = Arc::clone(&state.sessions);
    let home = sessions.ssh_exec(&session_id, "printf '%s' \"$HOME\"").await?;
    let home = home.trim().trim_matches('\r').to_string();
    if home.is_empty() {
        return Err(AppError::new("SSH_ERROR", "无法获取远程主目录"));
    }
    Ok(home)
}

#[tauri::command]
async fn monitor_snapshot(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<MonitorSnapshot, AppError> {
    let sessions = Arc::clone(&state.sessions);
    monitor::fetch_snapshot(&sessions, &session_id).await
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| AppError::internal(format!("无法获取应用数据目录：{e}")))?;
            let store = Arc::new(Store::load(data_dir)?);
            let info = build_app_info(&store);
            let local_shells = info.local_shells.clone();
            let events = Arc::new(AppEvents::new(app.handle().clone()));
            let sessions = Arc::new(SessionManager::new(events));
            app.manage(AppState {
                store,
                sessions,
                info,
                local_shells,
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(state) = window.try_state::<AppState>() {
                    state.sessions.close_all();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            list_profiles,
            save_profile,
            delete_profile,
            get_session_defaults,
            save_session_defaults_profile,
            delete_session_defaults_profile,
            set_session_defaults_enabled,
            set_active_session_defaults,
            probe_host,
            take_local_ssh_requests,
            get_ssh_config_info,
            resolve_ssh_target,
            connect_session,
            start_session,
            send_input,
            resize_session,
            close_session,
            sftp_list,
            sftp_mkdir,
            sftp_create_file,
            sftp_rename,
            sftp_delete,
            sftp_upload,
            sftp_download,
            sftp_read_text,
            sftp_write_text,
            get_ssh_home_dir,
            monitor_snapshot
        ])
        .run(tauri::generate_context!())
        .expect("error while running RustShell");
}