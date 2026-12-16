use crate::models::{AppError, OpenSshTarget, ProxyHop, SshConfigHostView, SshConfigInfo, SshConfigMatchView};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

const DEFAULT_IDENTITY_FILES: &[&str] = &["id_ed25519", "id_rsa", "id_ecdsa", "id_dsa"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BlockKind {
    Global,
    Host,
    Match,
}

#[derive(Debug, Clone)]
struct Block {
    kind: BlockKind,
    patterns: Vec<String>,
    match_raw: String,
    directives: Vec<(String, String)>,
}

#[derive(Debug, Clone)]
struct ResolvedInternal {
    matched: bool,
    host: String,
    port: u16,
    username: String,
    identity_files: Vec<String>,
    proxy_jump: Vec<ProxyHop>,
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn default_config_path(home: &Path) -> PathBuf {
    home.join(".ssh").join("config")
}

fn local_username() -> String {
    std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "root".to_string())
}

fn logical_lines(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut buffer = String::new();
    for raw in text.lines() {
        let line = raw.trim_end_matches('\r');
        let trimmed_end = line.trim_end();
        if let Some(without) = trimmed_end.strip_suffix('\\') {
            buffer.push_str(without);
            buffer.push(' ');
            continue;
        }
        if buffer.is_empty() {
            out.push(line.to_string());
        } else {
            buffer.push_str(trimmed_end);
            out.push(std::mem::take(&mut buffer));
        }
    }
    if !buffer.is_empty() {
        out.push(buffer);
    }
    out
}

fn split_directive(line: &str) -> Option<(String, String)> {
    let index = line.find(|c: char| c.is_whitespace() || c == '=')?;
    let key = line[..index].trim().to_ascii_lowercase();
    if key.is_empty() {
        return None;
    }
    let mut rest = line[index..].trim_start();
    if let Some(stripped) = rest.strip_prefix('=') {
        rest = stripped.trim_start();
    }
    Some((key, rest.to_string()))
}

fn push_block(current: &mut Option<Block>, blocks: &mut Vec<Block>) {
    if let Some(block) = current.take() {
        if block.kind != BlockKind::Global || !block.directives.is_empty() {
            blocks.push(block);
        }
    }
}

fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_ascii_lowercase().chars().collect();
    let t: Vec<char> = text.to_ascii_lowercase().chars().collect();
    let mut pi = 0usize;
    let mut ti = 0usize;
    let mut star: Option<usize> = None;
    let mut match_index = 0usize;
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            pi += 1;
            match_index = ti;
        } else if let Some(star_index) = star {
            pi = star_index + 1;
            match_index += 1;
            ti = match_index;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

fn pattern_list_match(text: &str, patterns: &[String]) -> bool {
    let mut positive = false;
    for raw in patterns {
        for pattern in raw.split(',') {
            let pattern = pattern.trim();
            if pattern.is_empty() {
                continue;
            }
            if let Some(negated) = pattern.strip_prefix('!') {
                if wildcard_match(negated, text) {
                    return false;
                }
            } else if wildcard_match(pattern, text) {
                positive = true;
            }
        }
    }
    positive
}

fn match_criteria_match(raw: &str, original: &str, current_host: &str, user: &str) -> bool {
    let tokens: Vec<&str> = raw.split_whitespace().collect();
    if tokens.is_empty() {
        return false;
    }
    let mut index = 0usize;
    let mut any = false;
    while index < tokens.len() {
        let token = tokens[index];
        index += 1;
        let lower = token.to_ascii_lowercase();
        let (key, inline_value) = match lower.split_once('=') {
            Some((key, value)) => (key.to_string(), Some(value.to_string())),
            None => (lower, None),
        };
        if key == "all" {
            any = true;
            continue;
        }
        let argument = if let Some(value) = inline_value {
            value
        } else if let Some(next) = tokens.get(index) {
            index += 1;
            next.to_string()
        } else {
            return false;
        };
        let matched = match key.as_str() {
            "originalhost" => pattern_list_match(original, &[argument]),
            "host" => pattern_list_match(current_host, &[argument]),
            "user" => pattern_list_match(user, &[argument]),
            // Unsupported Match predicates (exec, tagged, final, ...) never match so
            // we never apply a block whose condition we cannot evaluate faithfully.
            _ => return false,
        };
        if !matched {
            return false;
        }
        any = true;
    }
    any
}

fn home_from_token_path(token: &str, home: &Path) -> PathBuf {
    if let Some(rest) = token.strip_prefix("~/") {
        home.join(rest)
    } else if token == "~" {
        home.to_path_buf()
    } else {
        let path = PathBuf::from(token);
        if path.is_absolute() || token.starts_with("~/") {
            path
        } else {
            home.join(".ssh").join(token)
        }
    }
}

fn expand_include(value: &str, home: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for token in value.split_whitespace() {
        let path = if token.starts_with('~') {
            home_from_token_path(token, home)
        } else {
            let candidate = PathBuf::from(token);
            if candidate.is_absolute() {
                candidate
            } else {
                home.join(".ssh").join(candidate)
            }
        };
        let pattern = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if pattern.contains('*') || pattern.contains('?') {
            let parent = path.parent().map(Path::to_path_buf).unwrap_or_else(|| home.join(".ssh"));
            if let Ok(entries) = fs::read_dir(&parent) {
                let mut matches: Vec<PathBuf> = entries
                    .flatten()
                    .map(|entry| entry.path())
                    .filter(|entry| {
                        entry.is_file()
                            && wildcard_match(
                                &pattern,
                                &entry.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                            )
                    })
                    .collect();
                matches.sort();
                out.extend(matches);
            }
        } else if path.is_file() {
            out.push(path);
        }
    }
    out
}

fn load_config_into(path: &Path, home: &Path, blocks: &mut Vec<Block>, depth: usize) -> Result<(), AppError> {
    if depth > 8 {
        return Err(AppError::new("SSH_CONFIG_ERROR", "OpenSSH 配置 Include 嵌套过深"));
    }
    let text = fs::read_to_string(path).map_err(|e| {
        AppError::new(
            "SSH_CONFIG_ERROR",
            format!("读取 OpenSSH 配置 {} 失败：{e}", path.display()),
        )
    })?;
    let text = text.trim_start_matches('\u{feff}');
    let mut current: Option<Block> = None;
    for line in logical_lines(text) {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some((key, value)) = split_directive(trimmed) else {
            continue;
        };
        match key.as_str() {
            "host" => {
                push_block(&mut current, blocks);
                current = Some(Block {
                    kind: BlockKind::Host,
                    patterns: value.split_whitespace().map(str::to_string).collect(),
                    match_raw: String::new(),
                    directives: Vec::new(),
                });
            }
            "match" => {
                push_block(&mut current, blocks);
                current = Some(Block {
                    kind: BlockKind::Match,
                    patterns: Vec::new(),
                    match_raw: value.trim().to_string(),
                    directives: Vec::new(),
                });
            }
            "include" => {
                if current.as_ref().is_some_and(|block| block.kind == BlockKind::Global) {
                    push_block(&mut current, blocks);
                }
                let mut included: Vec<Block> = Vec::new();
                for inc_path in expand_include(&value, home) {
                    load_config_into(&inc_path, home, &mut included, depth + 1)?;
                }
                blocks.extend(included);
            }
            _ => {
                if current.is_none() {
                    current = Some(Block {
                        kind: BlockKind::Global,
                        patterns: Vec::new(),
                        match_raw: String::new(),
                        directives: Vec::new(),
                    });
                }
                if let Some(block) = current.as_mut() {
                    block.directives.push((key, value.trim().to_string()));
                }
            }
        }
    }
    push_block(&mut current, blocks);
    Ok(())
}

fn load_config(path: &Path, home: &Path) -> Result<Vec<Block>, AppError> {
    let mut blocks: Vec<Block> = Vec::new();
    load_config_into(path, home, &mut blocks, 0)?;
    Ok(blocks)
}

fn substitute_tokens(input: &str, original: &str, user: &str, port: u16, home: &Path) -> String {
    let mut out = String::new();
    let mut chars = input.chars();
    while let Some(c) = chars.next() {
        if c != '%' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('h') | Some('n') => out.push_str(original),
            Some('r') => out.push_str(user),
            Some('p') => out.push_str(&port.to_string()),
            Some('d') => out.push_str(&home.to_string_lossy()),
            Some('u') => out.push_str(&local_username()),
            Some('%') => out.push('%'),
            Some(other) => {
                out.push('%');
                out.push(other);
            }
            None => out.push('%'),
        }
    }
    if let Some(rest) = out.strip_prefix("~/") {
        home.join(rest).to_string_lossy().to_string()
    } else if out == "~" {
        home.to_string_lossy().to_string()
    } else {
        out
    }
}

fn normalize_path_text(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    if cfg!(windows) {
        text.replace('/', "\\")
    } else {
        text
    }
}

fn collect_identity_files(home: &Path, raw_list: &[String], original: &str, user: &str, port: u16) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push = |path: PathBuf| {
        if path.is_file() {
            let value = normalize_path_text(&path);
            if !out.iter().any(|existing| existing.eq_ignore_ascii_case(&value)) {
                out.push(value);
            }
        }
    };
    for raw in raw_list {
        let expanded = substitute_tokens(raw, original, user, port, home);
        push(PathBuf::from(expanded));
    }
    for name in DEFAULT_IDENTITY_FILES {
        push(home.join(".ssh").join(name));
    }
    out
}

fn parse_proxy_target(raw: &str) -> Result<(String, Option<String>, Option<u16>), AppError> {
    let item = raw.trim();
    let item = item.strip_prefix("ssh://").unwrap_or(item);
    if item.is_empty() {
        return Err(AppError::new("SSH_CONFIG_ERROR", "ProxyJump 条目为空"));
    }
    let (user, host_port) = match item.rsplit_once('@') {
        Some((user, host)) => (Some(user.to_string()), host),
        None => (None, item),
    };
    let (host, port) = if let Some(rest) = host_port.strip_prefix('[') {
        let Some(end) = rest.find(']') else {
            return Err(AppError::new("SSH_CONFIG_ERROR", format!("ProxyJump 主机格式无效：{raw}")));
        };
        let host = rest[..end].to_string();
        let after = &rest[end + 1..];
        let port = after.strip_prefix(':').and_then(|value| value.parse::<u16>().ok());
        (host, port)
    } else if let Some((host, port_text)) = host_port.rsplit_once(':') {
        if !host.contains(':') {
            match port_text.parse::<u16>() {
                Ok(port) if port > 0 => (host.to_string(), Some(port)),
                _ => return Err(AppError::new("SSH_CONFIG_ERROR", format!("ProxyJump 端口无效：{raw}"))),
            }
        } else {
            (host_port.to_string(), None)
        }
    } else {
        (host_port.to_string(), None)
    };
    if host.is_empty() {
        return Err(AppError::new("SSH_CONFIG_ERROR", format!("ProxyJump 主机为空：{raw}")));
    }
    Ok((host, user, port))
}

#[allow(clippy::too_many_arguments)]
fn resolve_internal(
    home: &Path,
    blocks: &[Block],
    alias: &str,
    user_override: Option<&str>,
    port_override: Option<u16>,
    depth: usize,
    visited: &mut HashSet<String>,
) -> Result<ResolvedInternal, AppError> {
    if depth > 8 {
        return Err(AppError::new("SSH_CONFIG_ERROR", "OpenSSH 配置 ProxyJump 链过深"));
    }
    let alias = alias.trim();
    if alias.is_empty() {
        return Err(AppError::new("VALIDATION", "请输入主机地址"));
    }
    let alias_key = alias.to_ascii_lowercase();
    if !visited.insert(alias_key) {
        return Err(AppError::new(
            "SSH_CONFIG_ERROR",
            format!("OpenSSH 配置 ProxyJump 存在循环：{alias}"),
        ));
    }
    let user_override = user_override.map(str::trim).filter(|value| !value.is_empty());
    let port_override = port_override.filter(|value| *value > 0);

    let original = alias;
    let mut hostname_raw: Option<String> = None;
    let mut user_opt: Option<String> = None;
    let mut port_opt: Option<u16> = None;
    let mut identity_raw: Vec<String> = Vec::new();
    let mut proxy_raw: Option<String> = None;
    let mut matched_any = false;
    let mut user_effective = user_override
        .map(str::to_string)
        .unwrap_or_else(local_username);
    let mut port_effective = port_override.unwrap_or(22);
    let mut current_hostname = alias.to_string();

    for block in blocks {
        let applies = match block.kind {
            BlockKind::Global => true,
            BlockKind::Host => pattern_list_match(original, &block.patterns),
            BlockKind::Match => match_criteria_match(&block.match_raw, original, &current_hostname, &user_effective),
        };
        if !applies {
            continue;
        }
        for (key, value) in &block.directives {
            let value = value.trim();
            match key.as_str() {
                "hostname" => {
                    matched_any = true;
                    if hostname_raw.is_none() && !value.is_empty() {
                        hostname_raw = Some(value.to_string());
                        current_hostname = substitute_tokens(value, original, &user_effective, port_effective, home);
                    }
                }
                "user" => {
                    matched_any = true;
                    if user_opt.is_none() && user_override.is_none() && !value.is_empty() {
                        user_opt = Some(value.to_string());
                        user_effective = value.to_string();
                    }
                }
                "port" => {
                    matched_any = true;
                    if port_opt.is_none() && port_override.is_none() {
                        if let Ok(port) = value.parse::<u16>() {
                            if port > 0 {
                                port_opt = Some(port);
                                port_effective = port;
                            }
                        }
                    }
                }
                "identityfile" => {
                    if !value.is_empty() {
                        matched_any = true;
                        identity_raw.push(value.to_string());
                    }
                }
                "proxyjump" => {
                    if proxy_raw.is_none() && !value.is_empty() {
                        matched_any = true;
                        proxy_raw = Some(value.to_string());
                    }
                }
                _ => {}
            }
        }
    }

    let username = user_override
        .map(str::to_string)
        .or(user_opt)
        .unwrap_or_else(local_username);
    let port = port_override.or(port_opt).unwrap_or(22);
    let host = match hostname_raw.as_deref() {
        Some(raw) => substitute_tokens(raw, original, &username, port, home),
        None => original.to_string(),
    };
    let identity_files = collect_identity_files(home, &identity_raw, original, &username, port);

    let mut proxy_jump: Vec<ProxyHop> = Vec::new();
    if let Some(raw_proxy) = proxy_raw.as_deref() {
        let raw_proxy = raw_proxy.trim();
        if !raw_proxy.is_empty() && !raw_proxy.eq_ignore_ascii_case("none") {
            for item in raw_proxy.split(',') {
                let item = item.trim();
                if item.is_empty() {
                    continue;
                }
                let (hop_alias, hop_user, hop_port) = parse_proxy_target(item)?;
                let mut hop_visited = visited.clone();
                let hop = resolve_internal(
                    home,
                    blocks,
                    &hop_alias,
                    hop_user.as_deref(),
                    hop_port,
                    depth + 1,
                    &mut hop_visited,
                )?;
                proxy_jump.extend(hop.proxy_jump);
                proxy_jump.push(ProxyHop {
                    host: hop.host,
                    port: hop.port,
                    username: hop.username,
                    identity_files: hop.identity_files,
                });
            }
        }
    }
    if proxy_jump.len() > 8 {
        return Err(AppError::new("SSH_CONFIG_ERROR", "OpenSSH 配置 ProxyJump 链过长"));
    }

    Ok(ResolvedInternal {
        matched: matched_any,
        host,
        port,
        username,
        identity_files,
        proxy_jump,
    })
}

fn resolve_in(
    home: &Path,
    host: &str,
    username: Option<&str>,
    port: Option<u16>,
) -> Result<OpenSshTarget, AppError> {
    let alias = host.trim();
    if alias.is_empty() {
        return Err(AppError::new("VALIDATION", "请输入主机地址"));
    }
    let path = default_config_path(home);
    let blocks = if path.is_file() {
        load_config(&path, home)?
    } else {
        Vec::new()
    };
    let mut visited: HashSet<String> = HashSet::new();
    let resolved = resolve_internal(home, &blocks, alias, username, port, 0, &mut visited)?;
    let username_out = if resolved.matched || username.is_some_and(|value| !value.trim().is_empty()) {
        Some(resolved.username.clone())
    } else {
        None
    };
    Ok(OpenSshTarget {
        matched: resolved.matched,
        original_host: alias.to_string(),
        host: resolved.host,
        port: resolved.port,
        username: username_out,
        identity_files: resolved.identity_files,
        proxy_jump: resolved.proxy_jump,
        config_path: path.to_string_lossy().to_string(),
    })
}

pub fn resolve_target(
    host: &str,
    username: Option<&str>,
    port: Option<u16>,
) -> Result<OpenSshTarget, AppError> {
    resolve_in(&home_dir(), host, username, port)
}

fn directive_first<'a>(block: &'a Block, key: &str) -> Option<&'a str> {
    block
        .directives
        .iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.as_str())
}

fn summarize_block(block: &Block) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(proxy) = directive_first(block, "proxyjump") {
        let proxy = proxy.trim();
        if !proxy.is_empty() && !proxy.eq_ignore_ascii_case("none") {
            parts.push(format!("经 {proxy} 跳转"));
        }
    }
    if let Some(hostname) = directive_first(block, "hostname") {
        let hostname = hostname.trim();
        if !hostname.is_empty() && hostname != "%h" {
            parts.push(format!("→ {hostname}"));
        }
    }
    if let Some(user) = directive_first(block, "user") {
        let user = user.trim();
        if !user.is_empty() {
            parts.push(format!("用户 {user}"));
        }
    }
    if let Some(port) = directive_first(block, "port") {
        let port = port.trim();
        if !port.is_empty() && port != "22" {
            parts.push(format!("端口 {port}"));
        }
    }
    if let Some(identity) = directive_first(block, "identityfile") {
        let identity = identity.trim();
        if !identity.is_empty() {
            let name = Path::new(identity)
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
                .unwrap_or_else(|| identity.to_string());
            parts.push(format!("私钥 {name}"));
        }
    }
    if parts.is_empty() {
        "仅其它选项".to_string()
    } else {
        parts.join(" · ")
    }
}

fn config_info_in(home: &Path) -> SshConfigInfo {
    let path = default_config_path(home);
    let exists = path.is_file();
    let path_text = path.to_string_lossy().to_string();
    if !exists {
        return SshConfigInfo {
            path: path_text,
            exists: false,
            hosts: Vec::new(),
            matches: Vec::new(),
            error: None,
        };
    }
    match load_config(&path, home) {
        Ok(blocks) => {
            let mut hosts: Vec<SshConfigHostView> = Vec::new();
            let mut matches: Vec<SshConfigMatchView> = Vec::new();
            for block in &blocks {
                match block.kind {
                    BlockKind::Global => {}
                    BlockKind::Host => {
                        let pattern = block.patterns.join(", ");
                        let connectable = if block.patterns.len() == 1 {
                            let candidate = block.patterns[0].trim();
                            if !candidate.is_empty()
                                && !candidate.contains('*')
                                && !candidate.contains('?')
                                && !candidate.contains('!')
                                && !candidate.contains(',')
                            {
                                Some(candidate.to_string())
                            } else {
                                None
                            }
                        } else {
                            None
                        };
                        hosts.push(SshConfigHostView {
                            pattern,
                            summary: summarize_block(block),
                            connectable,
                        });
                    }
                    BlockKind::Match => matches.push(SshConfigMatchView {
                        rule: format!("Match {}", block.match_raw.trim()),
                        summary: summarize_block(block),
                    }),
                }
            }
            SshConfigInfo {
                path: path_text,
                exists: true,
                hosts,
                matches,
                error: None,
            }
        }
        Err(err) => SshConfigInfo {
            path: path_text,
            exists: true,
            hosts: Vec::new(),
            matches: Vec::new(),
            error: Some(err.message),
        },
    }
}

pub fn config_info() -> SshConfigInfo {
    config_info_in(&home_dir())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_home(label: &str) -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "rustshell-ssh-config-{label}-{}-{nonce}",
            std::process::id()
        ));
        fs::create_dir_all(dir.join(".ssh")).expect("create temp .ssh");
        dir
    }

    const SAMPLE: &str = r#"Host www.example.test
  HostName www.example.test
  User root

Host centos
  HostName 192.168.60.128
  User root
  Port 22

Host jump-box
  HostName 1122.example.test
  User ops
  Port 11222
  IdentityFile ~/.ssh/id_ed25519
  ForwardAgent yes

Host ipmi-* j:* J:*
  HostName %h
  ProxyJump jump-box
  StrictHostKeyChecking no
  UserKnownHostsFile /dev/null
  LogLevel ERROR
  User svc

Match originalhost 11.*.*.1,10.*.*.1,11.*.*.2
  HostName %h
  ProxyJump jump-box
  StrictHostKeyChecking no
  UserKnownHostsFile /dev/null
  LogLevel ERROR
  User ops
"#;

    #[test]
    fn resolves_host_alias_match_rules_and_proxy_jump() {
        let home = temp_home("main");
        fs::write(default_config_path(&home), SAMPLE).expect("write config");
        fs::write(home.join(".ssh").join("id_ed25519"), "test-key").expect("write dummy key");

        let centos = resolve_in(&home, "centos", None, None).expect("resolve centos");
        assert!(centos.matched);
        assert_eq!(centos.host, "192.168.60.128");
        assert_eq!(centos.port, 22);
        assert_eq!(centos.username.as_deref(), Some("root"));
        assert!(centos.identity_files.iter().any(|p| p.ends_with("id_ed25519")));
        assert!(centos.proxy_jump.is_empty());

        let jump = resolve_in(&home, "jump-box", None, None).expect("resolve jump");
        assert_eq!(jump.host, "1122.example.test");
        assert_eq!(jump.port, 11222);
        assert_eq!(jump.username.as_deref(), Some("ops"));
        assert_eq!(jump.identity_files.len(), 1);

        let target = resolve_in(&home, "10.20.30.1", None, None).expect("resolve target");
        assert!(target.matched);
        assert_eq!(target.host, "10.20.30.1");
        assert_eq!(target.port, 22);
        assert_eq!(target.username.as_deref(), Some("ops"));
        assert!(target.identity_files.iter().any(|p| p.ends_with("id_ed25519")));
        assert_eq!(target.proxy_jump.len(), 1);
        let hop = &target.proxy_jump[0];
        assert_eq!(hop.host, "1122.example.test");
        assert_eq!(hop.port, 11222);
        assert_eq!(hop.username, "ops");
        assert!(hop.identity_files.iter().any(|p| p.ends_with("id_ed25519")));

        let overridden = resolve_in(&home, "10.1.2.1", Some("bob"), Some(2222)).expect("override");
        assert!(overridden.matched);
        assert_eq!(overridden.host, "10.1.2.1");
        assert_eq!(overridden.port, 2222);
        assert_eq!(overridden.username.as_deref(), Some("bob"));
        assert_eq!(overridden.proxy_jump.len(), 1);
        assert_eq!(overridden.proxy_jump[0].host, "1122.example.test");

        let wildcard = resolve_in(&home, "ipmi-srv", None, None).expect("wildcard");
        assert!(wildcard.matched);
        assert_eq!(wildcard.host, "ipmi-srv");
        assert_eq!(wildcard.username.as_deref(), Some("svc"));
        assert_eq!(wildcard.proxy_jump.len(), 1);
        assert_eq!(wildcard.proxy_jump[0].host, "1122.example.test");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn ignores_unmatched_hosts_and_summarizes_config() {
        let home = temp_home("info");
        fs::write(default_config_path(&home), SAMPLE).expect("write config");
        fs::write(home.join(".ssh").join("id_ed25519"), "test-key").expect("write dummy key");
        let unmatched = resolve_in(&home, "10.20.30.3", None, None).expect("unmatched");
        assert!(!unmatched.matched);
        assert!(unmatched.proxy_jump.is_empty());
        let info = config_info_in(&home);
        assert!(info.exists);
        assert!(info.error.is_none());
        assert!(info.hosts.iter().any(|h| h.pattern == "centos" && h.connectable.as_deref() == Some("centos")));
        assert!(info.hosts.iter().any(|h| h.pattern == "ipmi-*, j:*, J:*" && h.connectable.is_none()));
        assert!(info.matches.iter().any(|m| m.rule.contains("originalhost 11.*.*.1") && m.summary.contains("jump-box")));
        let _ = fs::remove_dir_all(&home);
    }
}