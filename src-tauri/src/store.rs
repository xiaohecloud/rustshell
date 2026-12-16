use crate::models::*;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use uuid::Uuid;

const PROFILES_FILE: &str = "profiles.json";
const KNOWN_HOSTS_FILE: &str = "known_hosts.json";
const DEFAULTS_FILE: &str = "session_defaults.json";
const KEY_FILE: &str = "secret.key";
const DEFAULT_GROUP: &str = "默认分组";

/// Encrypts saved passwords with AES-256-GCM. The random key lives next to the
/// data files in the per-user application data directory.
pub struct SecretCipher {
    key: [u8; 32],
}

impl SecretCipher {
    fn load_or_create(data_dir: &Path) -> Result<Self, AppError> {
        let key_path = data_dir.join(KEY_FILE);
        let key = if key_path.exists() {
            let raw = fs::read_to_string(&key_path)?;
            let bytes = B64
                .decode(raw.trim())
                .map_err(|e| AppError::new("CRYPTO", format!("密钥文件损坏：{e}")))?;
            if bytes.len() != 32 {
                return Err(AppError::new("CRYPTO", "密钥文件长度无效"));
            }
            let mut key = [0u8; 32];
            key.copy_from_slice(&bytes);
            key
        } else {
            let mut key = [0u8; 32];
            rand::rngs::OsRng.fill_bytes(&mut key);
            fs::write(&key_path, B64.encode(key))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&key_path, fs::Permissions::from_mode(0o600));
            }
            key
        };
        Ok(Self { key })
    }

    pub fn encrypt(&self, plaintext: &str) -> Result<String, AppError> {
        let cipher = Aes256Gcm::new_from_slice(&self.key)
            .map_err(|_| AppError::new("CRYPTO", "无法初始化加密器"))?;
        let mut nonce_bytes = [0u8; 12];
        rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ciphertext = cipher
            .encrypt(nonce, plaintext.as_bytes())
            .map_err(|_| AppError::new("CRYPTO", "凭据加密失败"))?;
        let mut payload = Vec::with_capacity(12 + ciphertext.len());
        payload.extend_from_slice(&nonce_bytes);
        payload.extend_from_slice(&ciphertext);
        Ok(B64.encode(payload))
    }

    pub fn decrypt(&self, encoded: &str) -> Result<String, AppError> {
        let payload = B64
            .decode(encoded)
            .map_err(|_| AppError::new("CRYPTO", "凭据解码失败"))?;
        if payload.len() < 13 {
            return Err(AppError::new("CRYPTO", "凭据数据无效"));
        }
        let (nonce_bytes, ciphertext) = payload.split_at(12);
        let cipher = Aes256Gcm::new_from_slice(&self.key)
            .map_err(|_| AppError::new("CRYPTO", "无法初始化加密器"))?;
        let plaintext = cipher
            .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
            .map_err(|_| AppError::new("CRYPTO", "凭据解密失败"))?;
        String::from_utf8(plaintext).map_err(|_| AppError::new("CRYPTO", "凭据内容无效"))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KnownHostRecord {
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
    pub added_at: String,
    pub updated_at: String,
}

pub struct Store {
    data_dir: PathBuf,
    profiles: RwLock<Vec<StoredProfile>>,
    known_hosts: RwLock<BTreeMap<String, KnownHostRecord>>,
    defaults: RwLock<StoredSessionDefaultsState>,
    cipher: SecretCipher,
}

fn non_empty_owned(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LegacySessionDefaults {
    #[serde(default)]
    username: String,
    #[serde(default)]
    port: u16,
    #[serde(default)]
    auth_method: String,
    #[serde(default)]
    private_key_path: Option<String>,
    #[serde(default)]
    password_enc: Option<String>,
    #[serde(default)]
    passphrase_enc: Option<String>,
}

/// Format used before configurations supported multiple authentication attempts.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LegacyProfileV2 {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    port: u16,
    #[serde(default)]
    auth_method: String,
    #[serde(default)]
    private_key_path: Option<String>,
    #[serde(default)]
    password_enc: Option<String>,
    #[serde(default)]
    passphrase_enc: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LegacyStateV2 {
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    active_id: Option<String>,
    #[serde(default)]
    profiles: Vec<LegacyProfileV2>,
}

fn legacy_attempt(
    username: &str,
    auth_method: &str,
    private_key_path: Option<&str>,
    password_enc: Option<String>,
    passphrase_enc: Option<String>,
) -> Option<StoredSessionDefaultsAttempt> {
    let username = username.trim().to_string();
    let is_key = auth_method == "key";
    let key_path = if is_key {
        non_empty_owned(private_key_path)
    } else {
        None
    };
    let password_enc = if is_key { None } else { password_enc };
    let passphrase_enc = if is_key { passphrase_enc } else { None };
    if username.is_empty() && key_path.is_none() && password_enc.is_none() && passphrase_enc.is_none() {
        return None;
    }
    Some(StoredSessionDefaultsAttempt {
        id: Uuid::new_v4().to_string(),
        username,
        auth_method: if is_key { "key".to_string() } else { "password".to_string() },
        private_key_path: key_path,
        password_enc,
        passphrase_enc,
    })
}

fn normalize_defaults_state(mut state: StoredSessionDefaultsState) -> StoredSessionDefaultsState {
    let mut seen_profile_ids: Vec<String> = Vec::new();
    for profile in &mut state.profiles {
        if profile.id.trim().is_empty() || seen_profile_ids.iter().any(|id| id == &profile.id) {
            profile.id = Uuid::new_v4().to_string();
        }
        seen_profile_ids.push(profile.id.clone());
        if profile.port == 0 {
            profile.port = 22;
        }
        let mut seen_attempt_ids: Vec<String> = Vec::new();
        for attempt in &mut profile.attempts {
            if attempt.id.trim().is_empty() || seen_attempt_ids.iter().any(|id| id == &attempt.id) {
                attempt.id = Uuid::new_v4().to_string();
            }
            seen_attempt_ids.push(attempt.id.clone());
            if attempt.auth_method == "key" {
                attempt.password_enc = None;
            } else {
                attempt.auth_method = "password".to_string();
                attempt.passphrase_enc = None;
            }
        }
    }
    if state.profiles.is_empty() {
        state.active_id = None;
    } else {
        let active_exists = state
            .active_id
            .as_deref()
            .map(|id| state.profiles.iter().any(|p| p.id == id))
            .unwrap_or(false);
        if !active_exists {
            state.active_id = Some(state.profiles[0].id.clone());
        }
    }
    state
}

fn migrate_state_v2(old: LegacyStateV2) -> StoredSessionDefaultsState {
    let mut state = StoredSessionDefaultsState {
        enabled: old.enabled.unwrap_or(true),
        active_id: old.active_id,
        profiles: Vec::new(),
    };
    for profile in old.profiles {
        let attempts = legacy_attempt(
            &profile.username,
            &profile.auth_method,
            profile.private_key_path.as_deref(),
            profile.password_enc,
            profile.passphrase_enc,
        )
        .into_iter()
        .collect();
        state.profiles.push(StoredSessionDefaultsProfile {
            id: profile.id,
            name: profile.name,
            port: if profile.port == 0 { 22 } else { profile.port },
            attempts,
        });
    }
    state
}

/// Parses the current format (configurations with attempts) or either earlier format
/// (v2 named single-auth configurations, v1 single configuration). Returns
/// (state, migrated); migrated asks the caller to persist the converted state.
fn parse_defaults_raw(
    raw: &str,
) -> Result<(StoredSessionDefaultsState, bool), serde_json::Error> {
    let value: serde_json::Value = serde_json::from_str(raw)?;
    if value.get("profiles").is_some()
        || value.get("activeId").is_some()
        || value.get("enabled").is_some()
    {
        let profiles = value.get("profiles").and_then(|p| p.as_array());
        let is_legacy_v2 = profiles
            .map(|items| !items.is_empty() && items.iter().all(|p| p.get("attempts").is_none()))
            .unwrap_or(false);
        if is_legacy_v2 {
            let old: LegacyStateV2 = serde_json::from_value(value)?;
            let state = migrate_state_v2(old);
            Ok((normalize_defaults_state(state), true))
        } else {
            let state: StoredSessionDefaultsState = serde_json::from_value(value)?;
            Ok((normalize_defaults_state(state), false))
        }
    } else {
        let old: LegacySessionDefaults = serde_json::from_value(value)?;
        let mut state = StoredSessionDefaultsState::default();
        if let Some(attempt) = legacy_attempt(
            &old.username,
            &old.auth_method,
            old.private_key_path.as_deref(),
            old.password_enc,
            old.passphrase_enc,
        ) {
            let id = Uuid::new_v4().to_string();
            state.profiles.push(StoredSessionDefaultsProfile {
                id: id.clone(),
                name: "配置1".to_string(),
                port: if old.port == 0 { 22 } else { old.port },
                attempts: vec![attempt],
            });
            state.active_id = Some(id);
        }
        Ok((state, true))
    }
}

/// Normalizes a host for display, storage and comparisons (strips IPv6 brackets).
pub fn normalize_host(host: &str) -> String {
    host.trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim()
        .to_ascii_lowercase()
}

pub fn known_host_key(host: &str, port: u16) -> String {
    let host = normalize_host(host);
    if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

fn atomic_write(path: &Path, content: &str) -> Result<(), AppError> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::new("STORAGE", "无效的数据文件路径"))?;
    fs::create_dir_all(parent)?;
    let tmp = parent.join(format!(
        ".{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("data")
    ));
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path).map_err(|e| AppError::new("STORAGE", format!("保存数据失败：{e}")))?;
    Ok(())
}

impl Store {
    pub fn load(data_dir: PathBuf) -> Result<Self, AppError> {
        fs::create_dir_all(&data_dir)?;
        let cipher = SecretCipher::load_or_create(&data_dir)?;

        let profiles_path = data_dir.join(PROFILES_FILE);
        let profiles: Vec<StoredProfile> = if profiles_path.exists() {
            let raw = fs::read_to_string(&profiles_path)?;
            if raw.trim().is_empty() {
                Vec::new()
            } else {
                serde_json::from_str(&raw).map_err(|e| {
                    AppError::new(
                        "STORAGE",
                        format!("会话配置文件 {} 解析失败：{e}", profiles_path.display()),
                    )
                })?
            }
        } else {
            Vec::new()
        };

        let known_path = data_dir.join(KNOWN_HOSTS_FILE);
        let known_hosts: BTreeMap<String, KnownHostRecord> = if known_path.exists() {
            let raw = fs::read_to_string(&known_path)?;
            if raw.trim().is_empty() {
                BTreeMap::new()
            } else {
                serde_json::from_str(&raw).map_err(|e| {
                    AppError::new(
                        "STORAGE",
                        format!("主机密钥文件 {} 解析失败：{e}", known_path.display()),
                    )
                })?
            }
        } else {
            BTreeMap::new()
        };

        let defaults_path = data_dir.join(DEFAULTS_FILE);
        let (defaults, migrated_defaults) = if defaults_path.exists() {
            let raw = fs::read_to_string(&defaults_path)?;
            if raw.trim().is_empty() {
                (StoredSessionDefaultsState::default(), false)
            } else {
                parse_defaults_raw(&raw).map_err(|e| {
                    AppError::new(
                        "STORAGE",
                        format!("默认会话属性文件 {} 解析失败：{e}", defaults_path.display()),
                    )
                })?
            }
        } else {
            (StoredSessionDefaultsState::default(), false)
        };
        if migrated_defaults {
            if let Ok(json) = serde_json::to_string_pretty(&defaults) {
                let _ = atomic_write(&defaults_path, &json);
            }
        }

        Ok(Self {
            data_dir,
            profiles: RwLock::new(profiles),
            known_hosts: RwLock::new(known_hosts),
            defaults: RwLock::new(defaults),
            cipher,
        })
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn list_profiles(&self) -> Vec<ProfileView> {
        let mut list: Vec<StoredProfile> = self
            .profiles
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        list.sort_by(|a, b| {
            a.group
                .to_lowercase()
                .cmp(&b.group.to_lowercase())
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        list.iter().map(ProfileView::from_stored).collect()
    }

    pub fn get_profile(&self, id: &str) -> Option<StoredProfile> {
        self.profiles
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|p| p.id == id)
            .cloned()
    }

    pub fn save_profile(&self, input: ProfileInput) -> Result<ProfileView, AppError> {
        let mut list = self
            .profiles
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

        let id = match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => id.to_string(),
            None => Uuid::new_v4().to_string(),
        };
        let existing = list.iter().find(|p| p.id == id).cloned();
        if input
            .id
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
            && existing.is_none()
        {
            return Err(AppError::new("NOT_FOUND", "要编辑的会话不存在，可能已被删除"));
        }

        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::new("VALIDATION", "请输入会话名称"));
        }
        let kind = match input.kind.trim() {
            "local" => "local",
            "ssh" | "" => "ssh",
            other => {
                return Err(AppError::new(
                    "VALIDATION",
                    format!("不支持的会话类型：{other}"),
                ))
            }
        };
        let group = {
            let g = input.group.trim();
            if g.is_empty() {
                DEFAULT_GROUP.to_string()
            } else {
                g.to_string()
            }
        };
        let initial_command = input
            .initial_command
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let incoming_password = input
            .password
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let incoming_passphrase = input
            .passphrase
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let remember_password = if kind == "local" {
            false
        } else {
            input.remember_password
        };

        let password_enc = if remember_password {
            match incoming_password {
                Some(pw) => Some(self.cipher.encrypt(&pw)?),
                None => existing.as_ref().and_then(|e| e.password_enc.clone()),
            }
        } else {
            None
        };
        let passphrase_enc = if remember_password {
            match incoming_passphrase {
                Some(pp) => Some(self.cipher.encrypt(&pp)?),
                None => existing.as_ref().and_then(|e| e.passphrase_enc.clone()),
            }
        } else {
            None
        };

        let (host, port, username, auth_method, private_key_path, local_shell) = if kind == "local" {
            (
                String::new(),
                22,
                String::new(),
                String::new(),
                None,
                input
                    .local_shell
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string),
            )
        } else {
            let host = input.host.trim().to_string();
            if host.is_empty() {
                return Err(AppError::new("VALIDATION", "请输入主机地址"));
            }
            let port = input.port.unwrap_or(22);
            if port == 0 {
                return Err(AppError::new("VALIDATION", "端口必须在 1-65535 之间"));
            }
            let username = input.username.trim().to_string();
            if username.is_empty() {
                return Err(AppError::new("VALIDATION", "请输入用户名"));
            }
            let auth_method = match input.auth_method.as_deref().unwrap_or("password") {
                "key" => "key",
                "password" | "" => "password",
                other => {
                    return Err(AppError::new(
                        "VALIDATION",
                        format!("不支持的认证方式：{other}"),
                    ))
                }
            };
            let private_key_path = if auth_method == "key" {
                let path = input
                    .private_key_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                if path.is_none() {
                    return Err(AppError::new("VALIDATION", "使用密钥认证时请选择私钥文件"));
                }
                path
            } else {
                None
            };
            (host, port, username, auth_method.to_string(), private_key_path, None)
        };

        let stored = StoredProfile {
            id: id.clone(),
            name,
            kind: kind.to_string(),
            group,
            host,
            port,
            username,
            auth_method,
            private_key_path,
            local_shell,
            remember_password,
            initial_command,
            password_enc,
            passphrase_enc,
            created_at: existing
                .as_ref()
                .map(|e| e.created_at.clone())
                .unwrap_or_else(|| now.clone()),
            updated_at: now,
        };

        if let Some(pos) = list.iter().position(|p| p.id == id) {
            list[pos] = stored.clone();
        } else {
            list.push(stored.clone());
        }

        let json = serde_json::to_string_pretty(&list)?;
        atomic_write(&self.data_dir.join(PROFILES_FILE), &json)?;
        *self.profiles.write().unwrap_or_else(|e| e.into_inner()) = list;
        Ok(ProfileView::from_stored(&stored))
    }

    pub fn delete_profile(&self, id: &str) -> Result<(), AppError> {
        let mut list = self
            .profiles
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let before = list.len();
        list.retain(|p| p.id != id);
        if list.len() == before {
            return Err(AppError::new("NOT_FOUND", "会话不存在，可能已被删除"));
        }
        let json = serde_json::to_string_pretty(&list)?;
        atomic_write(&self.data_dir.join(PROFILES_FILE), &json)?;
        *self.profiles.write().unwrap_or_else(|e| e.into_inner()) = list;
        Ok(())
    }

    /// Returns the saved password when the profile stores one, decrypted.
    pub fn saved_password(&self, profile_id: &str) -> Option<String> {
        let profile = self.get_profile(profile_id)?;
        if !profile.remember_password {
            return None;
        }
        let enc = profile.password_enc?;
        self.cipher.decrypt(&enc).ok()
    }

    pub fn saved_passphrase(&self, profile_id: &str) -> Option<String> {
        let profile = self.get_profile(profile_id)?;
        if !profile.remember_password {
            return None;
        }
        let enc = profile.passphrase_enc?;
        self.cipher.decrypt(&enc).ok()
    }


    // ---------- Default session properties (named configurations with ordered attempts) ----------

    fn defaults_snapshot(&self) -> StoredSessionDefaultsState {
        self.defaults
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn persist_defaults_state(
        &self,
        state: StoredSessionDefaultsState,
    ) -> Result<SessionDefaultsStateView, AppError> {
        let normalized = normalize_defaults_state(state);
        let json = serde_json::to_string_pretty(&normalized)?;
        atomic_write(&self.data_dir.join(DEFAULTS_FILE), &json)?;
        *self.defaults.write().unwrap_or_else(|e| e.into_inner()) = normalized.clone();
        Ok(SessionDefaultsStateView::from_stored(&normalized))
    }

    pub fn get_session_defaults(&self) -> SessionDefaultsStateView {
        let state = normalize_defaults_state(self.defaults_snapshot());
        SessionDefaultsStateView::from_stored(&state)
    }

    /// Creates or updates one named configuration together with its ordered
    /// authentication attempts. Credential fields omitted (None/empty) keep the
    /// existing encrypted value for the same attempt while "remember" stays on.
    pub fn save_session_defaults_profile(
        &self,
        input: SessionDefaultsProfileInput,
    ) -> Result<SessionDefaultsStateView, AppError> {
        let mut state = normalize_defaults_state(self.defaults_snapshot());
        let requested_id = non_empty_owned(input.id.as_deref());
        let existing_idx = requested_id
            .as_deref()
            .and_then(|id| state.profiles.iter().position(|p| p.id == id));
        if requested_id.is_some() && existing_idx.is_none() {
            return Err(AppError::new(
                "NOT_FOUND",
                "要编辑的默认配置不存在，可能已被删除",
            ));
        }
        let existing = existing_idx.map(|idx| state.profiles[idx].clone());

        let name = input.name.trim();
        if name.is_empty() {
            return Err(AppError::new("VALIDATION", "请输入配置名称"));
        }
        let port = input.port.unwrap_or(22);
        if port == 0 {
            return Err(AppError::new("VALIDATION", "默认端口必须在 1-65535 之间"));
        }
        if input.attempts.is_empty() {
            return Err(AppError::new("VALIDATION", "请至少添加一种认证方式"));
        }

        let mut attempts: Vec<StoredSessionDefaultsAttempt> = Vec::new();
        let mut used_ids: Vec<String> = Vec::new();
        for (index, attempt_input) in input.attempts.iter().enumerate() {
            let label = format!("认证方式 {}", index + 1);
            let username = attempt_input.username.trim();
            if username.is_empty() {
                return Err(AppError::new(
                    "VALIDATION",
                    format!("{label}：请输入用户名"),
                ));
            }
            let auth_method = match attempt_input.auth_method.as_deref().unwrap_or("password") {
                "key" => "key",
                "password" | "" => "password",
                other => {
                    return Err(AppError::new(
                        "VALIDATION",
                        format!("{label}：不支持的认证方式：{other}"),
                    ))
                }
            };
            let private_key_path = if auth_method == "key" {
                non_empty_owned(attempt_input.private_key_path.as_deref())
            } else {
                None
            };
            if auth_method == "key" && private_key_path.is_none() {
                return Err(AppError::new(
                    "VALIDATION",
                    format!("{label}：使用公钥认证时请选择默认私钥文件"),
                ));
            }
            let requested_attempt_id = non_empty_owned(attempt_input.id.as_deref());
            let existing_attempt = requested_attempt_id.as_deref().and_then(|id| {
                existing
                    .as_ref()
                    .and_then(|e| e.attempts.iter().find(|a| a.id == id))
            });
            let attempt_id = match requested_attempt_id {
                Some(id) if !used_ids.iter().any(|used| used == &id) => id,
                _ => Uuid::new_v4().to_string(),
            };
            used_ids.push(attempt_id.clone());

            let incoming_password = attempt_input
                .password
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let incoming_passphrase = attempt_input
                .passphrase
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let existing_password_enc = existing_attempt
                .filter(|a| a.auth_method != "key")
                .and_then(|a| a.password_enc.clone());
            let existing_passphrase_enc = existing_attempt
                .filter(|a| a.auth_method == "key")
                .and_then(|a| a.passphrase_enc.clone());

            let password_enc = if auth_method == "password" && attempt_input.remember_password {
                match incoming_password {
                    Some(pw) => Some(self.cipher.encrypt(&pw)?),
                    None => existing_password_enc,
                }
            } else {
                None
            };
            let passphrase_enc = if auth_method == "key" && attempt_input.remember_passphrase {
                match incoming_passphrase {
                    Some(pp) => Some(self.cipher.encrypt(&pp)?),
                    None => existing_passphrase_enc,
                }
            } else {
                None
            };

            attempts.push(StoredSessionDefaultsAttempt {
                id: attempt_id,
                username: username.to_string(),
                auth_method: auth_method.to_string(),
                private_key_path,
                password_enc,
                passphrase_enc,
            });
        }

        let id = existing
            .as_ref()
            .map(|e| e.id.clone())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let stored = StoredSessionDefaultsProfile {
            id: id.clone(),
            name: name.to_string(),
            port,
            attempts,
        };
        if let Some(idx) = existing_idx {
            state.profiles[idx] = stored;
        } else {
            state.profiles.push(stored);
            if state.active_id.is_none() {
                state.active_id = Some(id);
            }
        }
        self.persist_defaults_state(state)
    }

    pub fn delete_session_defaults_profile(
        &self,
        id: &str,
    ) -> Result<SessionDefaultsStateView, AppError> {
        let mut state = normalize_defaults_state(self.defaults_snapshot());
        let Some(idx) = state.profiles.iter().position(|p| p.id == id) else {
            return Err(AppError::new(
                "NOT_FOUND",
                "默认配置不存在，可能已被删除",
            ));
        };
        let removed = state.profiles.remove(idx);
        if state.active_id.as_deref() == Some(removed.id.as_str()) {
            state.active_id = state.profiles.first().map(|p| p.id.clone());
        }
        self.persist_defaults_state(state)
    }

    pub fn set_session_defaults_enabled(
        &self,
        enabled: bool,
    ) -> Result<SessionDefaultsStateView, AppError> {
        let mut state = normalize_defaults_state(self.defaults_snapshot());
        state.enabled = enabled;
        self.persist_defaults_state(state)
    }

    pub fn set_active_session_defaults(
        &self,
        id: &str,
    ) -> Result<SessionDefaultsStateView, AppError> {
        let mut state = normalize_defaults_state(self.defaults_snapshot());
        if !state.profiles.iter().any(|p| p.id == id) {
            return Err(AppError::new(
                "NOT_FOUND",
                "默认配置不存在，可能已被删除",
            ));
        }
        state.active_id = Some(id.to_string());
        self.persist_defaults_state(state)
    }

    /// Finds a specific authentication attempt for a connection request. The master
    /// switch must be on. For password attempts the username must match; for key
    /// attempts the private key path must match (the username may be overridden).
    pub fn find_default_attempt_for_connect(
        &self,
        config_id: &str,
        attempt_id: &str,
        username: &str,
        auth_method: &str,
        private_key_path: Option<&str>,
    ) -> Option<StoredSessionDefaultsAttempt> {
        let state = normalize_defaults_state(self.defaults_snapshot());
        if !state.enabled {
            return None;
        }
        let profile = state.profiles.iter().find(|p| p.id == config_id)?;
        let attempt = profile.attempts.iter().find(|a| a.id == attempt_id)?;
        if attempt.auth_method != auth_method {
            return None;
        }
        if auth_method == "key" {
            let saved_path = attempt
                .private_key_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let actual_path = private_key_path.map(str::trim).filter(|s| !s.is_empty());
            if saved_path.is_none() || saved_path != actual_path {
                return None;
            }
        } else if attempt.username.trim() != username.trim() {
            return None;
        }
        Some(attempt.clone())
    }

    pub fn decrypt_attempt_password(&self, attempt: &StoredSessionDefaultsAttempt) -> Option<String> {
        if attempt.auth_method == "key" {
            return None;
        }
        let encoded = attempt.password_enc.clone()?;
        self.cipher.decrypt(&encoded).ok()
    }

    pub fn decrypt_attempt_passphrase(&self, attempt: &StoredSessionDefaultsAttempt) -> Option<String> {
        if attempt.auth_method != "key" {
            return None;
        }
        let encoded = attempt.passphrase_enc.clone()?;
        self.cipher.decrypt(&encoded).ok()
    }

    pub fn known_host(&self, host: &str, port: u16) -> Option<KnownHostRecord> {
        self.known_hosts
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&known_host_key(host, port))
            .cloned()
    }

    pub fn host_key_info(
        &self,
        host: &str,
        port: u16,
        key_type: &str,
        fingerprint: &str,
    ) -> HostKeyInfo {
        let known = self.known_host(host, port);
        let status = match &known {
            None => "new",
            Some(k) if k.fingerprint == fingerprint => "known",
            Some(_) => "changed",
        };
        HostKeyInfo {
            host: normalize_host(host),
            port,
            key_type: key_type.to_string(),
            fingerprint: fingerprint.to_string(),
            status: status.to_string(),
            known_fingerprint: known.as_ref().map(|k| k.fingerprint.clone()),
            known_key_type: known.map(|k| k.key_type),
        }
    }

    pub fn upsert_known_host(
        &self,
        host: &str,
        port: u16,
        key_type: &str,
        fingerprint: &str,
    ) -> Result<(), AppError> {
        let key = known_host_key(host, port);
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let mut map = self
            .known_hosts
            .write()
            .unwrap_or_else(|e| e.into_inner());
        let added_at = map
            .get(&key)
            .map(|r| r.added_at.clone())
            .unwrap_or_else(|| now.clone());
        map.insert(
            key,
            KnownHostRecord {
                host: normalize_host(host),
                port,
                key_type: key_type.to_string(),
                fingerprint: fingerprint.to_string(),
                added_at,
                updated_at: now,
            },
        );
        let snapshot = map.clone();
        drop(map);
        let json = serde_json::to_string_pretty(&snapshot)?;
        atomic_write(&self.data_dir.join(KNOWN_HOSTS_FILE), &json)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store() -> (Store, PathBuf) {
        let dir = std::env::temp_dir().join(format!("rustshell-test-{}", Uuid::new_v4()));
        let store = Store::load(dir.clone()).expect("store loads");
        (store, dir)
    }

    #[test]
    fn cipher_roundtrip_and_wrong_key() {
        let dir = std::env::temp_dir().join(format!("rustshell-cipher-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let cipher = SecretCipher::load_or_create(&dir).unwrap();
        let enc = cipher.encrypt("p@ssw0rd-中文").unwrap();
        assert_ne!(enc, "p@ssw0rd-中文");
        assert_eq!(cipher.decrypt(&enc).unwrap(), "p@ssw0rd-中文");
        let dir2 = std::env::temp_dir().join(format!("rustshell-cipher-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir2).unwrap();
        let other = SecretCipher::load_or_create(&dir2).unwrap();
        assert!(other.decrypt(&enc).is_err());
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&dir2);
    }

    #[test]
    fn profile_crud_encrypts_and_keeps_credentials() {
        let (store, dir) = temp_store();
        assert!(store.list_profiles().is_empty());

        let view = store
            .save_profile(ProfileInput {
                name: " 生产服务器 ".into(),
                kind: "ssh".into(),
                host: "10.0.0.5".into(),
                port: Some(2222),
                username: "root".into(),
                auth_method: Some("password".into()),
                remember_password: true,
                password: Some("secret".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(view.name, "生产服务器");
        assert_eq!(view.group, "默认分组");
        assert!(view.has_password);
        assert_eq!(store.saved_password(&view.id).as_deref(), Some("secret"));

        // Persisted file must not contain the plaintext password.
        let raw = fs::read_to_string(dir.join(PROFILES_FILE)).unwrap();
        assert!(!raw.contains("secret"));

        // Editing without a new password keeps the old encrypted credential.
        let edited = store
            .save_profile(ProfileInput {
                id: Some(view.id.clone()),
                name: "生产服务器 Web".into(),
                kind: "ssh".into(),
                host: "10.0.0.5".into(),
                port: Some(2222),
                username: "deploy".into(),
                auth_method: Some("password".into()),
                remember_password: true,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(edited.username, "deploy");
        assert_eq!(store.saved_password(&view.id).as_deref(), Some("secret"));

        // Turning off remember clears the stored credential.
        let cleared = store
            .save_profile(ProfileInput {
                id: Some(view.id.clone()),
                name: "生产服务器 Web".into(),
                kind: "ssh".into(),
                host: "10.0.0.5".into(),
                port: Some(2222),
                username: "deploy".into(),
                auth_method: Some("password".into()),
                remember_password: false,
                ..Default::default()
            })
            .unwrap();
        assert!(!cleared.has_password);
        assert_eq!(store.saved_password(&view.id), None);

        // Reload from disk yields the same profile.
        let reloaded = Store::load(dir.clone()).unwrap();
        assert_eq!(reloaded.list_profiles().len(), 1);
        assert_eq!(reloaded.list_profiles()[0].username, "deploy");

        reloaded.delete_profile(&view.id).unwrap();
        assert!(reloaded.list_profiles().is_empty());
        assert!(reloaded.delete_profile("missing").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn profile_validation() {
        let (store, dir) = temp_store();
        assert_eq!(
            store
                .save_profile(ProfileInput {
                    name: "x".into(),
                    kind: "ssh".into(),
                    host: "h".into(),
                    username: "u".into(),
                    auth_method: Some("key".into()),
                    ..Default::default()
                })
                .unwrap_err()
                .code,
            "VALIDATION"
        );
        assert!(store
            .save_profile(ProfileInput {
                name: "".into(),
                kind: "local".into(),
                ..Default::default()
            })
            .is_err());
        let local = store
            .save_profile(ProfileInput {
                name: "PowerShell".into(),
                kind: "local".into(),
                local_shell: Some("powershell".into()),
                remember_password: true,
                password: Some("ignored".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(local.kind, "local");
        assert!(!local.has_password);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn known_hosts_status_transitions() {
        let (store, dir) = temp_store();
        let fp1 = "SHA256:aaaa";
        let fp2 = "SHA256:bbbb";
        let info = store.host_key_info("Example.COM", 22, "ssh-ed25519", fp1);
        assert_eq!(info.status, "new");
        assert_eq!(info.host, "example.com");

        store
            .upsert_known_host("example.com", 22, "ssh-ed25519", fp1)
            .unwrap();
        assert_eq!(
            store.host_key_info("example.com", 22, "ssh-ed25519", fp1).status,
            "known"
        );
        let changed = store.host_key_info("example.com", 22, "ssh-ed25519", fp2);
        assert_eq!(changed.status, "changed");
        assert_eq!(changed.known_fingerprint.as_deref(), Some(fp1));
        // Different port is a different host entry.
        assert_eq!(
            store.host_key_info("example.com", 2222, "ssh-ed25519", fp1).status,
            "new"
        );

        store
            .upsert_known_host("example.com", 22, "ssh-ed25519", fp2)
            .unwrap();
        assert_eq!(
            store.host_key_info("example.com", 22, "ssh-ed25519", fp2).status,
            "known"
        );
        let reloaded = Store::load(dir.clone()).unwrap();
        assert_eq!(
            reloaded.known_host("example.com", 22).unwrap().fingerprint,
            fp2
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn defaults_profiles_attempts_crud_encryption() {
        let (store, dir) = temp_store();
        let initial = store.get_session_defaults();
        assert!(initial.enabled);
        assert_eq!(initial.active_id, None);
        assert!(initial.profiles.is_empty());

        let key_path = "C:\\Users\\me\\.ssh\\id_ed25519";
        let key_path2 = "C:\\Users\\me\\.ssh\\id_rsa_work";

        // Config 1 with two ordered authentication attempts: root + key, then deploy + password.
        let state1 = store
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                name: " 配置1 ".into(),
                port: Some(2222),
                attempts: vec![
                    SessionDefaultsAttemptInput {
                        username: " root ".into(),
                        auth_method: Some("key".into()),
                        private_key_path: Some(key_path.into()),
                        remember_passphrase: true,
                        passphrase: Some("key-pass-123".into()),
                        ..Default::default()
                    },
                    SessionDefaultsAttemptInput {
                        username: "deploy".into(),
                        auth_method: Some("password".into()),
                        remember_password: true,
                        password: Some("pw-456".into()),
                        ..Default::default()
                    },
                ],
                ..Default::default()
            })
            .unwrap();
        assert_eq!(state1.profiles.len(), 1);
        let cfg1 = &state1.profiles[0];
        assert_eq!(cfg1.name, "配置1");
        assert_eq!(cfg1.port, 2222);
        assert_eq!(cfg1.attempts.len(), 2);
        assert_eq!(cfg1.attempts[0].username, "root");
        assert_eq!(cfg1.attempts[0].auth_method, "key");
        assert_eq!(cfg1.attempts[0].private_key_path.as_deref(), Some(key_path));
        assert!(!cfg1.attempts[0].has_password);
        assert!(cfg1.attempts[0].has_passphrase);
        assert_eq!(cfg1.attempts[1].username, "deploy");
        assert_eq!(cfg1.attempts[1].auth_method, "password");
        assert!(cfg1.attempts[1].has_password);
        assert!(!cfg1.attempts[1].has_passphrase);
        let cfg1_id = cfg1.id.clone();
        let key_attempt_id = cfg1.attempts[0].id.clone();
        let password_attempt_id = cfg1.attempts[1].id.clone();
        assert_ne!(key_attempt_id, password_attempt_id);
        assert_eq!(state1.active_id.as_deref(), Some(cfg1_id.as_str()));

        // Secrets never hit the file in plaintext; attempts are stored in order.
        let raw = fs::read_to_string(dir.join(DEFAULTS_FILE)).unwrap();
        assert!(!raw.contains("key-pass-123"));
        assert!(!raw.contains("pw-456"));
        assert!(raw.contains("\"attempts\""));
        assert!(raw.contains("\"activeId\""));

        // Credential lookup: password attempts require the same username; key attempts
        // require the same key file (username may be overridden via user@host).
        let key_attempt = store
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "root", "key", Some(key_path))
            .expect("key attempt");
        assert_eq!(store.decrypt_attempt_passphrase(&key_attempt).as_deref(), Some("key-pass-123"));
        assert_eq!(store.decrypt_attempt_password(&key_attempt), None);
        assert!(store
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "admin", "key", Some(key_path))
            .is_some());
        assert!(store
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "root", "key", Some(key_path2))
            .is_none());
        assert!(store
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "root", "password", Some(key_path))
            .is_none());
        let pw_attempt = store
            .find_default_attempt_for_connect(&cfg1_id, &password_attempt_id, "deploy", "password", None)
            .expect("password attempt");
        assert_eq!(store.decrypt_attempt_password(&pw_attempt).as_deref(), Some("pw-456"));
        assert!(store
            .find_default_attempt_for_connect(&cfg1_id, &password_attempt_id, "other", "password", None)
            .is_none());

        // Config 2 (added while config 1 is active); active stays on config 1.
        let state2 = store
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                name: "配置2".into(),
                port: Some(22),
                attempts: vec![SessionDefaultsAttemptInput {
                    username: "ops".into(),
                    auth_method: Some("password".into()),
                    remember_password: true,
                    password: Some("ops-pw".into()),
                    ..Default::default()
                }],
                ..Default::default()
            })
            .unwrap();
        assert_eq!(state2.profiles.len(), 2);
        let cfg2_id = state2.profiles[1].id.clone();
        assert_eq!(state2.active_id.as_deref(), Some(cfg1_id.as_str()));
        let raw = fs::read_to_string(dir.join(DEFAULTS_FILE)).unwrap();
        assert!(!raw.contains("ops-pw"));

        // Master switch off disables default-attempt credential lookup; configs remain.
        let disabled = store.set_session_defaults_enabled(false).unwrap();
        assert!(!disabled.enabled);
        assert_eq!(disabled.profiles.len(), 2);
        assert!(store
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "root", "key", Some(key_path))
            .is_none());
        assert!(store
            .find_default_attempt_for_connect(&cfg2_id, &state2.profiles[1].attempts[0].id, "ops", "password", None)
            .is_none());
        store.set_session_defaults_enabled(true).unwrap();

        // Switch active to config 2; both configs' attempts remain addressable by ids.
        let active2 = store.set_active_session_defaults(&cfg2_id).unwrap();
        assert_eq!(active2.active_id.as_deref(), Some(cfg2_id.as_str()));
        assert!(store
            .find_default_attempt_for_connect(&cfg2_id, &active2.profiles[1].attempts[0].id, "ops", "password", None)
            .is_some());
        assert!(store
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "root", "key", Some(key_path))
            .is_some());

        // Reload from disk keeps attempts, order, active config and encrypted secrets.
        let reloaded = Store::load(dir.clone()).unwrap();
        let reloaded_state = reloaded.get_session_defaults();
        assert!(reloaded_state.enabled);
        assert_eq!(reloaded_state.profiles.len(), 2);
        assert_eq!(reloaded_state.active_id.as_deref(), Some(cfg2_id.as_str()));
        assert_eq!(reloaded_state.profiles[0].attempts.len(), 2);
        let rk = reloaded
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "root", "key", Some(key_path))
            .unwrap();
        assert_eq!(reloaded.decrypt_attempt_passphrase(&rk).as_deref(), Some("key-pass-123"));

        // Edit config 1: reorder attempts, add a third attempt, keep old secrets when inputs are blank.
        let updated = reloaded
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                id: Some(cfg1_id.clone()),
                name: "配置1 · 重排".into(),
                port: Some(2222),
                attempts: vec![
                    SessionDefaultsAttemptInput {
                        id: Some(password_attempt_id.clone()),
                        username: "deploy".into(),
                        auth_method: Some("password".into()),
                        remember_password: true,
                        password: None,
                        ..Default::default()
                    },
                    SessionDefaultsAttemptInput {
                        id: Some(key_attempt_id.clone()),
                        username: "root".into(),
                        auth_method: Some("key".into()),
                        private_key_path: Some(key_path.into()),
                        remember_passphrase: true,
                        passphrase: None,
                        ..Default::default()
                    },
                    SessionDefaultsAttemptInput {
                        username: "bob".into(),
                        auth_method: Some("key".into()),
                        private_key_path: Some(key_path2.into()),
                        remember_passphrase: false,
                        ..Default::default()
                    },
                ],
                ..Default::default()
            })
            .unwrap();
        let cfg1_updated = updated.profiles.iter().find(|p| p.id == cfg1_id).unwrap();
        assert_eq!(cfg1_updated.name, "配置1 · 重排");
        assert_eq!(cfg1_updated.attempts.len(), 3);
        assert_eq!(cfg1_updated.attempts[0].id, password_attempt_id);
        assert_eq!(cfg1_updated.attempts[0].username, "deploy");
        assert_eq!(cfg1_updated.attempts[1].id, key_attempt_id);
        assert_eq!(cfg1_updated.attempts[2].username, "bob");
        assert_eq!(cfg1_updated.attempts[2].private_key_path.as_deref(), Some(key_path2));
        assert!(!cfg1_updated.attempts[2].has_passphrase);
        let kept_pw = reloaded
            .find_default_attempt_for_connect(&cfg1_id, &password_attempt_id, "deploy", "password", None)
            .unwrap();
        assert_eq!(reloaded.decrypt_attempt_password(&kept_pw).as_deref(), Some("pw-456"));
        let kept_key = reloaded
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "root", "key", Some(key_path))
            .unwrap();
        assert_eq!(reloaded.decrypt_attempt_passphrase(&kept_key).as_deref(), Some("key-pass-123"));

        // Removing an attempt drops it; unchecking "remember" clears only that credential.
        let removed = reloaded
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                id: Some(cfg1_id.clone()),
                name: "配置1 · 重排".into(),
                port: Some(2222),
                attempts: vec![SessionDefaultsAttemptInput {
                    id: Some(key_attempt_id.clone()),
                    username: "root".into(),
                    auth_method: Some("key".into()),
                    private_key_path: Some(key_path.into()),
                    remember_passphrase: false,
                    passphrase: None,
                    ..Default::default()
                }],
                ..Default::default()
            })
            .unwrap();
        let cfg1_final = removed.profiles.iter().find(|p| p.id == cfg1_id).unwrap();
        assert_eq!(cfg1_final.attempts.len(), 1);
        assert_eq!(cfg1_final.attempts[0].id, key_attempt_id);
        assert!(!cfg1_final.attempts[0].has_passphrase);
        assert!(reloaded
            .find_default_attempt_for_connect(&cfg1_id, &password_attempt_id, "deploy", "password", None)
            .is_none());
        let cleared_key = reloaded
            .find_default_attempt_for_connect(&cfg1_id, &key_attempt_id, "root", "key", Some(key_path))
            .unwrap();
        assert_eq!(reloaded.decrypt_attempt_passphrase(&cleared_key), None);

        // Deleting the active config moves active to the remaining config; deleting all clears it.
        let after_delete = reloaded.delete_session_defaults_profile(&cfg2_id).unwrap();
        assert_eq!(after_delete.profiles.len(), 1);
        assert_eq!(after_delete.active_id.as_deref(), Some(cfg1_id.as_str()));
        let empty = reloaded.delete_session_defaults_profile(&cfg1_id).unwrap();
        assert!(empty.profiles.is_empty());
        assert_eq!(empty.active_id, None);
        assert_eq!(reloaded.delete_session_defaults_profile("missing").unwrap_err().code, "NOT_FOUND");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn defaults_attempts_validation_and_migrations() {
        let (store, dir) = temp_store();
        let valid_attempt = SessionDefaultsAttemptInput {
            username: "root".into(),
            auth_method: Some("password".into()),
            ..Default::default()
        };
        let err = store
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                name: "配置1".into(),
                port: Some(22),
                attempts: vec![],
                ..Default::default()
            })
            .unwrap_err();
        assert_eq!(err.code, "VALIDATION");
        let err = store
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                name: "配置1".into(),
                port: Some(22),
                attempts: vec![SessionDefaultsAttemptInput {
                    username: "  ".into(),
                    auth_method: Some("password".into()),
                    ..Default::default()
                }],
                ..Default::default()
            })
            .unwrap_err();
        assert_eq!(err.code, "VALIDATION");
        let err = store
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                name: "配置1".into(),
                port: Some(0),
                attempts: vec![valid_attempt.clone()],
                ..Default::default()
            })
            .unwrap_err();
        assert_eq!(err.code, "VALIDATION");
        let err = store
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                name: "配置1".into(),
                port: Some(22),
                attempts: vec![SessionDefaultsAttemptInput {
                    username: "root".into(),
                    auth_method: Some("key".into()),
                    private_key_path: None,
                    ..Default::default()
                }],
                ..Default::default()
            })
            .unwrap_err();
        assert_eq!(err.code, "VALIDATION");
        let err = store
            .save_session_defaults_profile(SessionDefaultsProfileInput {
                id: Some("missing".into()),
                name: "配置1".into(),
                port: Some(22),
                attempts: vec![valid_attempt],
                ..Default::default()
            })
            .unwrap_err();
        assert_eq!(err.code, "NOT_FOUND");
        assert_eq!(store.set_active_session_defaults("missing").unwrap_err().code, "NOT_FOUND");
        let _ = fs::remove_dir_all(&dir);

        // v2 named single-auth configurations migrate into configurations with one attempt.
        let v2_dir = std::env::temp_dir().join(format!("rustshell-v2-{}", Uuid::new_v4()));
        fs::create_dir_all(&v2_dir).unwrap();
        let key_path = "C:\\Users\\me\\.ssh\\id_ed25519";
        let legacy_v2 = serde_json::json!({
            "enabled": true,
            "activeId": "cfg-2",
            "profiles": [
                { "id": "cfg-1", "name": "配置1", "username": "root", "port": 2200, "authMethod": "key", "privateKeyPath": key_path, "passwordEnc": null, "passphraseEnc": null },
                { "id": "cfg-2", "name": "配置2", "username": "ops", "port": 22, "authMethod": "password", "privateKeyPath": null, "passwordEnc": null, "passphraseEnc": null }
            ]
        });
        fs::write(v2_dir.join(DEFAULTS_FILE), serde_json::to_string_pretty(&legacy_v2).unwrap()).unwrap();
        let migrated_v2 = Store::load(v2_dir.clone()).unwrap();
        let state = migrated_v2.get_session_defaults();
        assert!(state.enabled);
        assert_eq!(state.profiles.len(), 2);
        assert_eq!(state.active_id.as_deref(), Some("cfg-2"));
        assert_eq!(state.profiles[0].name, "配置1");
        assert_eq!(state.profiles[0].port, 2200);
        assert_eq!(state.profiles[0].attempts.len(), 1);
        assert_eq!(state.profiles[0].attempts[0].username, "root");
        assert_eq!(state.profiles[0].attempts[0].auth_method, "key");
        assert_eq!(state.profiles[0].attempts[0].private_key_path.as_deref(), Some(key_path));
        assert_eq!(state.profiles[1].attempts.len(), 1);
        assert_eq!(state.profiles[1].attempts[0].username, "ops");
        assert_eq!(state.profiles[1].attempts[0].auth_method, "password");
        let rewritten = fs::read_to_string(v2_dir.join(DEFAULTS_FILE)).unwrap();
        assert!(rewritten.contains("\"attempts\""));
        let _ = fs::remove_dir_all(&v2_dir);

        // v1 single-configuration JSON migrates into "配置1" with one attempt.
        let v1_dir = std::env::temp_dir().join(format!("rustshell-v1-{}", Uuid::new_v4()));
        fs::create_dir_all(&v1_dir).unwrap();
        let legacy_v1 = serde_json::json!({
            "username": "root",
            "port": 2200,
            "authMethod": "key",
            "privateKeyPath": key_path,
            "passwordEnc": null,
            "passphraseEnc": null
        });
        fs::write(v1_dir.join(DEFAULTS_FILE), serde_json::to_string_pretty(&legacy_v1).unwrap()).unwrap();
        let migrated_v1 = Store::load(v1_dir.clone()).unwrap();
        let state = migrated_v1.get_session_defaults();
        assert!(state.enabled);
        assert_eq!(state.profiles.len(), 1);
        assert_eq!(state.profiles[0].name, "配置1");
        assert_eq!(state.profiles[0].attempts.len(), 1);
        assert_eq!(state.profiles[0].attempts[0].username, "root");
        let _ = fs::remove_dir_all(&v1_dir);
    }
}
