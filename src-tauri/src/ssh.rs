use crate::models::{AppError, ProxyHop};
use crate::store::normalize_host;
use russh::client::{self, Config, Handle, Handler, Msg};
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{ChannelReadHalf, ChannelWriteHalf, Disconnect};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::timeout;

const PROBE_TIMEOUT: Duration = Duration::from_secs(12);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone)]
pub struct ServerKey {
    pub key_type: String,
    pub fingerprint: String,
}

pub struct SshConnection {
    pub handle: Handle<SshClientHandler>,
    pub read_half: ChannelReadHalf,
    pub writer: ChannelWriteHalf<Msg>,
    pub server_key: ServerKey,
    /// Keeps every jump-host SSH connection alive while the target session is open.
    pub jump_handles: Vec<Handle<SshClientHandler>>,
}

pub struct SshConnectParams {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: String,
    pub password: Option<String>,
    pub private_key_path: Option<String>,
    pub passphrase: Option<String>,
    pub cols: u16,
    pub rows: u16,
    pub trust_fingerprint: Option<String>,
    pub known_fingerprint: Option<String>,
    pub proxy_jump: Vec<ProxyHop>,
}

fn client_config() -> Config {
    let mut config = Config::default();
    config.keepalive_interval = Some(Duration::from_secs(30));
    config.keepalive_max = 3;
    config.inactivity_timeout = None;
    config
}

fn extract_server_key(key: &PublicKeyOrCertificate) -> ServerKey {
    let public = key.public_key();
    ServerKey {
        key_type: public.algorithm().as_str().to_string(),
        fingerprint: public.fingerprint(HashAlg::Sha256).to_string(),
    }
}

struct ProbeHandler {
    captured: Arc<Mutex<Option<ServerKey>>>,
}

impl Handler for ProbeHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        if let Ok(mut guard) = self.captured.lock() {
            *guard = Some(extract_server_key(server_public_key));
        }
        Ok(true)
    }
}

pub struct SshClientHandler {
    captured: Arc<Mutex<Option<ServerKey>>>,
    trusted_fingerprint: Option<String>,
    known_fingerprint: Option<String>,
    accept_any: bool,
}

impl SshClientHandler {
    fn jump() -> Self {
        Self {
            captured: Arc::new(Mutex::new(None)),
            trusted_fingerprint: None,
            known_fingerprint: None,
            accept_any: true,
        }
    }
}

impl Handler for SshClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let info = extract_server_key(server_public_key);
        let accepted = if self.accept_any {
            true
        } else {
            match &self.trusted_fingerprint {
                Some(trusted) => trusted == &info.fingerprint,
                None => self.known_fingerprint.as_deref() == Some(info.fingerprint.as_str()),
            }
        };
        if let Ok(mut guard) = self.captured.lock() {
            *guard = Some(info);
        }
        Ok(accepted)
    }
}

fn validate_target(host: &str, port: u16, username: &str) -> Result<String, AppError> {
    let host = normalize_host(host);
    if host.is_empty() {
        return Err(AppError::new("VALIDATION", "请输入主机地址"));
    }
    if host.contains(char::is_whitespace) {
        return Err(AppError::new("VALIDATION", "主机地址不能包含空格"));
    }
    if port == 0 {
        return Err(AppError::new("VALIDATION", "端口必须在 1-65535 之间"));
    }
    if username.trim().is_empty() {
        return Err(AppError::new("VALIDATION", "请输入用户名"));
    }
    Ok(host)
}

fn map_connect_error(err: russh::Error, host: &str, port: u16) -> AppError {
    if matches!(err, russh::Error::UnknownKey) {
        return AppError::new(
            "HOST_KEY_UNTRUSTED",
            format!("服务器 {host}:{port} 的主机密钥未受信任，请确认指纹后再连接"),
        );
    }
    let text = err.to_string();
    if let russh::Error::IO(io) = &err {
        return AppError::new(
            "CONNECT_FAILED",
            format!("无法连接到 {host}:{port}：{io}"),
        );
    }
    if text.contains("No common") {
        return AppError::new(
            "CONNECT_FAILED",
            format!("无法与 {host}:{port} 协商加密算法：{text}"),
        );
    }
    AppError::new("CONNECT_FAILED", format!("连接 {host}:{port} 失败：{text}"))
}

/// Connects, performs key exchange, and returns the server host key without authenticating.
pub async fn probe_host_key(
    host: &str,
    port: u16,
    proxy_jump: &[ProxyHop],
) -> Result<ServerKey, AppError> {
    let host = normalize_host(host);
    if host.is_empty() {
        return Err(AppError::new("VALIDATION", "请输入主机地址"));
    }
    if port == 0 {
        return Err(AppError::new("VALIDATION", "端口必须在 1-65535 之间"));
    }
    let captured: Arc<Mutex<Option<ServerKey>>> = Arc::new(Mutex::new(None));
    let handler = ProbeHandler {
        captured: captured.clone(),
    };
    let connect_future = connect_through_jumps(
        proxy_jump,
        &host,
        port,
        handler,
        Arc::new(client_config()),
    );
    let probe_timeout = if proxy_jump.is_empty() {
        PROBE_TIMEOUT
    } else {
        Duration::from_secs(25)
    };
    let (handle, _jump_handles) = match timeout(probe_timeout, connect_future).await {
        Err(_) => {
            return Err(AppError::new(
                "TIMEOUT",
                format!("连接 {host}:{port} 超时，请检查网络或防火墙"),
            ))
        }
        Ok(Err(err)) => return Err(err),
        Ok(Ok(value)) => value,
    };
    let _ = handle
        .disconnect(Disconnect::ByApplication, "host key probe", "en")
        .await;
    let key = captured
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .ok_or_else(|| AppError::new("CONNECT_FAILED", "服务器未提供主机密钥"))?;
    Ok(key)
}

fn map_auth_error(err: russh::Error) -> AppError {
    AppError::new("AUTH_FAILED", format!("认证过程失败：{err}"))
}

async fn try_keyboard_interactive(
    handle: &mut Handle<SshClientHandler>,
    username: &str,
    password: &str,
) -> Result<bool, AppError> {
    let mut response = match handle
        .authenticate_keyboard_interactive_start(username, None)
        .await
    {
        Ok(r) => r,
        Err(_) => return Ok(false),
    };
    for _ in 0..4 {
        match response {
            client::KeyboardInteractiveAuthResponse::Success => return Ok(true),
            client::KeyboardInteractiveAuthResponse::Failure { .. } => return Ok(false),
            client::KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                let answers: Vec<String> = prompts
                    .iter()
                    .map(|p| {
                        if p.echo {
                            String::new()
                        } else {
                            password.to_string()
                        }
                    })
                    .collect();
                response = handle
                    .authenticate_keyboard_interactive_respond(answers)
                    .await
                    .map_err(map_auth_error)?;
            }
        }
    }
    Ok(false)
}

async fn authenticate(
    handle: &mut Handle<SshClientHandler>,
    username: &str,
    auth_method: &str,
    password: Option<String>,
    private_key_path: Option<String>,
    passphrase: Option<String>,
) -> Result<(), AppError> {
    // OpenSSH always probes "none" authentication first. Internal hosts behind a
    // ProxyJump are sometimes configured to accept it for the forwarded user, while
    // rejecting ordinary public-key/password methods.
    if let Ok(result) = handle.authenticate_none(username).await {
        if result.success() {
            return Ok(());
        }
    }
    match auth_method {
        "password" => {
            let pw = password.ok_or_else(|| {
                AppError::new("AUTH_REQUIRED", "该会话未保存密码，请输入登录密码")
            })?;
            let result = handle
                .authenticate_password(username, pw.clone())
                .await
                .map_err(map_auth_error)?;
            if result.success() {
                return Ok(());
            }
            if try_keyboard_interactive(handle, username, &pw).await? {
                return Ok(());
            }
            Err(AppError::new(
                "AUTH_FAILED",
                "认证失败：用户名或密码错误（也可能服务器仅允许密钥 / 二次验证登录）",
            ))
        }
        "key" => {
            let path = private_key_path.ok_or_else(|| {
                AppError::new("VALIDATION", "使用密钥认证时请选择私钥文件")
            })?;
            if !std::path::Path::new(&path).is_file() {
                return Err(AppError::new(
                    "KEY_ERROR",
                    format!("找不到私钥文件：{path}"),
                ));
            }
            let pass_opt = passphrase.as_deref().filter(|s| !s.is_empty());
            let key = match russh::keys::load_secret_key(&path, pass_opt) {
                Ok(key) => key,
                Err(russh::keys::Error::KeyIsEncrypted) => {
                    return Err(AppError::new(
                        "KEY_PASSPHRASE_REQUIRED",
                        "私钥已加密，请输入私钥口令",
                    ));
                }
                Err(russh::keys::Error::IO(io)) => {
                    return Err(AppError::new(
                        "KEY_ERROR",
                        format!("读取私钥文件失败：{io}"),
                    ));
                }
                Err(err) => {
                    if pass_opt.is_some() {
                        return Err(AppError::new(
                            "KEY_PASSPHRASE_INVALID",
                            format!("私钥口令错误，或私钥格式无效：{err}"),
                        ));
                    }
                    return Err(AppError::new(
                        "KEY_ERROR",
                        format!("私钥格式无效或不受支持：{err}"),
                    ));
                }
            };
            let rsa_hash = handle
                .best_supported_rsa_hash()
                .await
                .map_err(map_auth_error)?
                .flatten();
            let key = PrivateKeyWithHashAlg::new(Arc::new(key), rsa_hash);
            let result = handle
                .authenticate_publickey(username, key)
                .await
                .map_err(map_auth_error)?;
            if result.success() {
                Ok(())
            } else {
                Err(AppError::new(
                    "AUTH_FAILED",
                    "认证失败：服务器拒绝了该私钥（请确认公钥已加入服务器 authorized_keys，且用户名正确）",
                ))
            }
        }
        other => Err(AppError::new(
            "VALIDATION",
            format!("不支持的认证方式：{other}"),
        )),
    }
}

async fn authenticate_jump(
    handle: &mut Handle<SshClientHandler>,
    hop: &ProxyHop,
    index: usize,
) -> Result<(), AppError> {
    let label = format!("跳板机 {index}（{}@{}:{}）", hop.username, hop.host, hop.port);
    let keys: Vec<String> = hop
        .identity_files
        .iter()
        .filter(|path| std::path::Path::new(path).is_file())
        .cloned()
        .collect();
    if keys.is_empty() {
        return Err(AppError::new(
            "PROXY_AUTH_ERROR",
            format!("无法登录{label}：OpenSSH 配置和默认路径中没有可用私钥（当前不支持跳板机密码认证）"),
        ));
    }
    let mut last_message = String::from("认证失败");
    for key_path in &keys {
        match authenticate(
            handle,
            hop.username.trim(),
            "key",
            None,
            Some(key_path.clone()),
            None,
        )
        .await
        {
            Ok(()) => return Ok(()),
            Err(err) => {
                if err.code == "KEY_PASSPHRASE_REQUIRED" {
                    return Err(AppError::new(
                        "PROXY_AUTH_ERROR",
                        format!("无法登录{label}：私钥 {key_path} 已加密，当前不支持跳板机加密私钥口令"),
                    ));
                }
                last_message = err.message;
            }
        }
    }
    Err(AppError::new(
        "PROXY_AUTH_ERROR",
        format!("无法登录{label}：{last_message}"),
    ))
}

async fn connect_through_jumps<H>(
    proxy: &[ProxyHop],
    target_host: &str,
    target_port: u16,
    target_handler: H,
    config: Arc<Config>,
) -> Result<(Handle<H>, Vec<Handle<SshClientHandler>>), AppError>
where
    H: Handler<Error = russh::Error> + Send + 'static,
{
    let mut jump_handles: Vec<Handle<SshClientHandler>> = Vec::new();
    if proxy.is_empty() {
        let handle = client::connect(config, (target_host, target_port), target_handler)
            .await
            .map_err(|err| map_connect_error(err, target_host, target_port))?;
        return Ok((handle, jump_handles));
    }
    for (index, hop) in proxy.iter().enumerate() {
        let handler = SshClientHandler::jump();
        let mut handle = if let Some(previous) = jump_handles.last() {
            let channel = previous
                .channel_open_direct_tcpip(hop.host.clone(), hop.port as u32, "127.0.0.1", 0)
                .await
                .map_err(|err| {
                    AppError::new(
                        "PROXY_ERROR",
                        format!(
                            "跳板机 {} 无法转发到 {}:{}：{err}",
                            index + 1,
                            hop.host,
                            hop.port
                        ),
                    )
                })?;
            client::connect_stream(config.clone(), channel.into_stream(), handler)
                .await
                .map_err(|err| map_connect_error(err, &hop.host, hop.port))?
        } else {
            client::connect(config.clone(), (hop.host.as_str(), hop.port), handler)
                .await
                .map_err(|err| map_connect_error(err, &hop.host, hop.port))?
        };
        authenticate_jump(&mut handle, hop, index + 1).await?;
        jump_handles.push(handle);
    }
    let previous = jump_handles
        .last()
        .ok_or_else(|| AppError::new("PROXY_ERROR", "跳板机链为空"))?;
    let channel = previous
        .channel_open_direct_tcpip(target_host.to_string(), target_port as u32, "127.0.0.1", 0)
        .await
        .map_err(|err| {
            AppError::new(
                "PROXY_ERROR",
                format!("跳板机无法转发到目标 {target_host}:{target_port}：{err}"),
            )
        })?;
    let handle = client::connect_stream(config, channel.into_stream(), target_handler)
        .await
        .map_err(|err| map_connect_error(err, target_host, target_port))?;
    Ok((handle, jump_handles))
}

pub async fn open_ssh(params: SshConnectParams) -> Result<SshConnection, AppError> {
    let host = validate_target(&params.host, params.port, &params.username)?;
    let port = params.port;
    let cols = params.cols.max(1) as u32;
    let rows = params.rows.max(1) as u32;
    let captured: Arc<Mutex<Option<ServerKey>>> = Arc::new(Mutex::new(None));
    let handler = SshClientHandler {
        captured: captured.clone(),
        trusted_fingerprint: params.trust_fingerprint.clone(),
        known_fingerprint: params.known_fingerprint.clone(),
        accept_any: false,
    };

    let work = async {
        let (mut handle, jump_handles) = connect_through_jumps(
            &params.proxy_jump,
            &host,
            port,
            handler,
            Arc::new(client_config()),
        )
        .await?;

        authenticate(
            &mut handle,
            params.username.trim(),
            &params.auth_method,
            params.password.clone(),
            params.private_key_path.clone(),
            params.passphrase.clone(),
        )
        .await?;

        let channel = handle.channel_open_session().await.map_err(|e| {
            if matches!(e, russh::Error::UnknownKey) {
                return AppError::new(
                    "HOST_KEY_UNTRUSTED",
                    "服务器主机密钥未受信任，请确认指纹后再连接",
                );
            }
            AppError::new("CONNECT_FAILED", format!("打开 SSH 会话通道失败：{e}"))
        })?;
        let (read_half, writer) = channel.split();
        writer
            .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
            .await
            .map_err(|e| AppError::new("CONNECT_FAILED", format!("申请伪终端失败：{e}")))?;
        writer
            .request_shell(true)
            .await
            .map_err(|e| AppError::new("CONNECT_FAILED", format!("启动远程 Shell 失败：{e}")))?;
        Ok::<
            (
                Handle<SshClientHandler>,
                ChannelReadHalf,
                ChannelWriteHalf<Msg>,
                Vec<Handle<SshClientHandler>>,
            ),
            AppError,
        >((handle, read_half, writer, jump_handles))
    };

    match timeout(CONNECT_TIMEOUT, work).await {
        Err(_) => Err(AppError::new(
            "TIMEOUT",
            format!("连接 {host}:{port} 超时，请检查网络、端口或防火墙"),
        )),
        Ok(Err(mut err)) => {
            if err.code == "HOST_KEY_UNTRUSTED" {
                if let Ok(guard) = captured.lock() {
                    if let Some(key) = guard.as_ref() {
                        err.message = format!(
                            "服务器 {host}:{port} 的主机密钥未受信任（{}，{}）。请确认指纹后再连接。",
                            key.key_type, key.fingerprint
                        );
                    }
                }
            }
            Err(err)
        }
        Ok(Ok((handle, read_half, writer, jump_handles))) => {
            let server_key = captured
                .lock()
                .ok()
                .and_then(|guard| guard.clone())
                .ok_or_else(|| AppError::new("CONNECT_FAILED", "服务器未提供主机密钥"))?;
            Ok(SshConnection {
                handle,
                read_half,
                writer,
                server_key,
                jump_handles,
            })
        }
    }
}
