use crate::models::*;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::FileType;
use std::fmt::Display;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

fn sftp_err(err: impl Display) -> AppError {
    AppError::new("SFTP_ERROR", format!("SFTP 操作失败：{err}"))
}

fn join_remote(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

fn entry_permissions(ft: FileType, meta: &russh_sftp::client::fs::Metadata) -> String {
    let kind = match ft {
        FileType::Dir => 'd',
        FileType::File => '-',
        FileType::Symlink => 'l',
        FileType::Other => '?',
    };
    format!("{kind}{}", meta.permissions())
}

pub async fn list_dir(sftp: &SftpSession, path: &str) -> Result<SftpListing, AppError> {
    let requested = if path.trim().is_empty() { "." } else { path.trim() };
    let canonical = sftp
        .canonicalize(requested.to_string())
        .await
        .map_err(sftp_err)?;
    let dir_path = canonical;
    let read_dir = sftp.read_dir(dir_path.clone()).await.map_err(sftp_err)?;
    let mut entries: Vec<SftpEntry> = Vec::new();
    for entry in read_dir {
        let name = entry.file_name();
        let meta = entry.metadata();
        let ft = entry.file_type();
        entries.push(SftpEntry {
            path: join_remote(&dir_path, &name),
            is_dir: ft.is_dir(),
            is_symlink: ft.is_symlink(),
            size: meta.len(),
            modified: meta.mtime.map(|v| v as i64),
            permissions: entry_permissions(ft, &meta),
            name,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(SftpListing {
        path: dir_path,
        entries,
        mode: None,
    })
}

pub async fn create_file(sftp: &SftpSession, path: &str) -> Result<(), AppError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(AppError::new("VALIDATION", "文件路径不能为空"));
    }
    if sftp.metadata(path.to_string()).await.is_ok() {
        return Err(AppError::new("SFTP_EXISTS", "同名文件或文件夹已存在"));
    }
    let file = sftp.create(path.to_string()).await.map_err(sftp_err)?;
    file.close()
        .await
        .map_err(|e| AppError::new("SFTP_ERROR", format!("关闭远程文件失败：{e}")))?;
    Ok(())
}

pub async fn make_dir(sftp: &SftpSession, path: &str) -> Result<(), AppError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(AppError::new("VALIDATION", "文件夹路径不能为空"));
    }
    sftp.create_dir(path.to_string()).await.map_err(sftp_err)
}

pub async fn rename(sftp: &SftpSession, old_path: &str, new_path: &str) -> Result<(), AppError> {
    if old_path.trim().is_empty() || new_path.trim().is_empty() {
        return Err(AppError::new("VALIDATION", "路径不能为空"));
    }
    sftp.rename(old_path.to_string(), new_path.to_string())
        .await
        .map_err(sftp_err)
}

fn delete_inner<'a>(sftp: &'a SftpSession, path: String) -> BoxFuture<'a, Result<(), AppError>> {
    Box::pin(async move {
        let meta = sftp
            .symlink_metadata(path.clone())
            .await
            .map_err(sftp_err)?;
        if meta.file_type().is_dir() {
            let children: Vec<String> = {
                let read_dir = sftp.read_dir(path.clone()).await.map_err(sftp_err)?;
                read_dir
                    .map(|e| e.file_name())
                    .collect()
            };
            for name in children {
                let child_path = join_remote(&path, &name);
                delete_inner(sftp, child_path).await?;
            }
            sftp.remove_dir(path).await.map_err(sftp_err)
        } else {
            sftp.remove_file(path).await.map_err(sftp_err)
        }
    })
}

pub async fn delete_path(sftp: &SftpSession, path: &str) -> Result<(), AppError> {
    if path.trim().is_empty() {
        return Err(AppError::new("VALIDATION", "路径不能为空"));
    }
    delete_inner(sftp, path.trim().to_string()).await
}

pub async fn upload_paths(
    sftp: &SftpSession,
    local_paths: Vec<String>,
    remote_dir: &str,
) -> Vec<SftpTransferResult> {
    let mut results = Vec::new();
    let remote_dir = remote_dir.trim();
    for local in local_paths {
        let lp = PathBuf::from(&local);
        let name = lp
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| local.clone());
        let rp = join_remote(remote_dir, &name);
        let outcome = upload_inner(sftp, lp.clone(), rp.clone()).await;
        results.push(match outcome {
            Ok(bytes) => SftpTransferResult {
                name,
                local_path: local,
                remote_path: rp,
                bytes,
                ok: true,
                error: None,
            },
            Err(err) => SftpTransferResult {
                name,
                local_path: local,
                remote_path: rp,
                bytes: 0,
                ok: false,
                error: Some(err.message),
            },
        });
    }
    results
}

fn upload_inner<'a>(
    sftp: &'a SftpSession,
    local: PathBuf,
    remote: String,
) -> BoxFuture<'a, Result<u64, AppError>> {
    Box::pin(async move {
        let meta = tokio::fs::metadata(&local).await.map_err(|e| {
            AppError::new(
                "SFTP_ERROR",
                format!("读取本地路径 {} 失败：{e}", local.display()),
            )
        })?;
        if meta.is_dir() {
            let exists = sftp.try_exists(remote.clone()).await.map_err(sftp_err)?;
            if !exists {
                sftp.create_dir(remote.clone()).await.map_err(sftp_err)?;
            }
            let mut total = 0u64;
            let mut rd = tokio::fs::read_dir(&local).await?;
            while let Some(entry) = rd.next_entry().await? {
                let ft = entry.file_type().await?;
                if ft.is_symlink() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                let child_remote = join_remote(&remote, &name);
                total += upload_inner(sftp, entry.path(), child_remote).await?;
            }
            Ok(total)
        } else if meta.is_file() {
            let mut local_file = tokio::fs::File::open(&local).await?;
            let mut remote_file = sftp.create(remote.clone()).await.map_err(sftp_err)?;
            let mut buf = vec![0u8; 64 * 1024];
            let mut total = 0u64;
            loop {
                let n = local_file.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                remote_file
                    .write_all(&buf[..n])
                    .await
                    .map_err(|e| AppError::new("SFTP_ERROR", format!("上传写入失败：{e}")))?;
                total += n as u64;
            }
            remote_file
                .close()
                .await
                .map_err(|e| AppError::new("SFTP_ERROR", format!("关闭远程文件失败：{e}")))?;
            Ok(total)
        } else {
            Err(AppError::new(
                "SFTP_ERROR",
                format!("不支持的本地文件类型：{}", local.display()),
            ))
        }
    })
}

fn download_file<'a>(
    sftp: &'a SftpSession,
    remote: String,
    local: PathBuf,
) -> BoxFuture<'a, Result<u64, AppError>> {
    Box::pin(async move {
        if let Some(parent) = local.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }
        let mut remote_file = sftp.open(remote.clone()).await.map_err(sftp_err)?;
        let mut local_file = tokio::fs::File::create(&local).await.map_err(|e| {
            AppError::new(
                "SFTP_ERROR",
                format!("无法创建本地文件 {}：{e}", local.display()),
            )
        })?;
        let mut buf = vec![0u8; 64 * 1024];
        let mut total = 0u64;
        loop {
            let n = remote_file
                .read(&mut buf)
                .await
                .map_err(|e| AppError::new("SFTP_ERROR", format!("下载读取失败：{e}")))?;
            if n == 0 {
                break;
            }
            local_file
                .write_all(&buf[..n])
                .await
                .map_err(|e| AppError::new("SFTP_ERROR", format!("写入本地文件失败：{e}")))?;
            total += n as u64;
        }
        let _ = remote_file.close().await;
        local_file
            .flush()
            .await
            .map_err(|e| AppError::new("SFTP_ERROR", format!("写入本地文件失败：{e}")))?;
        Ok(total)
    })
}

fn download_dir<'a>(
    sftp: &'a SftpSession,
    remote: String,
    local: PathBuf,
) -> BoxFuture<'a, Result<u64, AppError>> {
    Box::pin(async move {
        tokio::fs::create_dir_all(&local).await?;
        let children: Vec<(String, bool)> = {
            let read_dir = sftp.read_dir(remote.clone()).await.map_err(sftp_err)?;
            read_dir
                .map(|e| {
                    (
                        e.file_name(),
                        e.file_type().is_dir(),
                    )
                })
                .collect()
        };
        let mut total = 0u64;
        for (name, is_dir) in children {
            let child_remote = join_remote(&remote, &name);
            let child_local = local.join(&name);
            if is_dir {
                total += download_dir(sftp, child_remote, child_local).await?;
            } else {
                total += download_file(sftp, child_remote, child_local).await?;
            }
        }
        Ok(total)
    })
}

pub async fn download_path(
    sftp: &SftpSession,
    remote_path: &str,
    local_path: &str,
) -> Result<u64, AppError> {
    let remote_path = remote_path.trim();
    if remote_path.is_empty() {
        return Err(AppError::new("VALIDATION", "远程路径不能为空"));
    }
    if local_path.trim().is_empty() {
        return Err(AppError::new("VALIDATION", "本地保存路径不能为空"));
    }
    let mut local = PathBuf::from(local_path);
    if local.is_dir() {
        let remote_name = remote_path
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or("download");
        if !remote_name.is_empty() {
            local = local.join(remote_name);
        }
    }
    let stat = sftp
        .metadata(remote_path.to_string())
        .await
        .map_err(sftp_err)?;
    if stat.file_type().is_dir() {
        download_dir(sftp, remote_path.to_string(), local).await
    } else {
        download_file(sftp, remote_path.to_string(), local).await
    }
}

pub const MAX_EDITABLE_FILE_BYTES: u64 = 2 * 1024 * 1024;

fn utf16_to_string(bytes: &[u8], little: bool) -> Result<String, AppError> {
    if bytes.len() % 2 != 0 {
        return Err(AppError::new("SFTP_ENCODING", "UTF-16 文件长度无效"));
    }
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| {
            if little {
                u16::from_le_bytes([pair[0], pair[1]])
            } else {
                u16::from_be_bytes([pair[0], pair[1]])
            }
        })
        .collect();
    String::from_utf16(&units)
        .map_err(|_| AppError::new("SFTP_ENCODING", "UTF-16 文件内容无效，无法解码"))
}

fn decode_text(bytes: &[u8]) -> Result<(String, &'static str), AppError> {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let content = std::str::from_utf8(&bytes[3..])
            .map_err(|_| AppError::new("SFTP_ENCODING", "UTF-8 BOM 文件编码无效"))?;
        return Ok((content.to_string(), "utf-8-bom"));
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return Ok((utf16_to_string(&bytes[2..], true)?, "utf-16le"));
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return Ok((utf16_to_string(&bytes[2..], false)?, "utf-16be"));
    }
    if bytes.iter().take(8192).any(|byte| *byte == 0) {
        return Err(AppError::new(
            "SFTP_BINARY",
            "二进制文件无法在文本编辑器中打开，请使用下载按钮",
        ));
    }
    match std::str::from_utf8(bytes) {
        Ok(content) => Ok((content.to_string(), "utf-8")),
        Err(_) => Err(AppError::new(
            "SFTP_ENCODING",
            "文件不是 UTF-8 / UTF-16 编码（可能是 GBK 等本地编码），暂不支持编辑",
        )),
    }
}

fn encode_text(content: &str, encoding: &str) -> Result<Vec<u8>, AppError> {
    match encoding {
        "utf-8" => Ok(content.as_bytes().to_vec()),
        "utf-8-bom" => {
            let mut bytes = vec![0xEF, 0xBB, 0xBF];
            bytes.extend_from_slice(content.as_bytes());
            Ok(bytes)
        }
        "utf-16le" => {
            let mut bytes = vec![0xFF, 0xFE];
            for unit in content.encode_utf16() {
                bytes.extend_from_slice(&unit.to_le_bytes());
            }
            Ok(bytes)
        }
        "utf-16be" => {
            let mut bytes = vec![0xFE, 0xFF];
            for unit in content.encode_utf16() {
                bytes.extend_from_slice(&unit.to_be_bytes());
            }
            Ok(bytes)
        }
        other => Err(AppError::new(
            "SFTP_ENCODING",
            format!("不支持的文本编码：{other}"),
        )),
    }
}

pub async fn read_text_file(
    sftp: &SftpSession,
    path: &str,
    max_bytes: u64,
) -> Result<SftpTextFile, AppError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(AppError::new("VALIDATION", "文件路径不能为空"));
    }
    let meta = sftp.metadata(path.to_string()).await.map_err(sftp_err)?;
    if meta.file_type().is_dir() {
        return Err(AppError::new("SFTP_ERROR", "不能以文本方式打开文件夹"));
    }
    if meta.len() > max_bytes {
        return Err(AppError::new(
            "SFTP_TOO_LARGE",
            format!(
                "文件过大（{}），超过编辑器上限 {}，请下载后编辑",
                meta.len(),
                max_bytes
            ),
        ));
    }
    let mut file = sftp.open(path.to_string()).await.map_err(sftp_err)?;
    let mut bytes: Vec<u8> = Vec::with_capacity(meta.len() as usize);
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .await
            .map_err(|e| AppError::new("SFTP_ERROR", format!("读取远程文件失败：{e}")))?;
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&buf[..n]);
        if bytes.len() as u64 > max_bytes {
            let _ = file.close().await;
            return Err(AppError::new(
                "SFTP_TOO_LARGE",
                format!("文件过大，超过编辑器上限 {max_bytes}，请下载后编辑"),
            ));
        }
    }
    let _ = file.close().await;
    let size = bytes.len() as u64;
    let (content, encoding) = decode_text(&bytes)?;
    Ok(SftpTextFile {
        path: path.to_string(),
        content,
        size,
        modified: meta.mtime.map(|value| value as i64),
        encoding: encoding.to_string(),
    })
}

pub async fn write_text_file(
    sftp: &SftpSession,
    path: &str,
    content: &str,
    encoding: &str,
) -> Result<SftpWriteResult, AppError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(AppError::new("VALIDATION", "文件路径不能为空"));
    }
    let bytes = encode_text(content, encoding)?;
    if bytes.len() as u64 > MAX_EDITABLE_FILE_BYTES * 4 {
        return Err(AppError::new(
            "SFTP_TOO_LARGE",
            "文件内容过大，无法保存",
        ));
    }
    let mut file = sftp.create(path.to_string()).await.map_err(sftp_err)?;
    file.write_all(&bytes)
        .await
        .map_err(|e| AppError::new("SFTP_ERROR", format!("写入远程文件失败：{e}")))?;
    file.close()
        .await
        .map_err(|e| AppError::new("SFTP_ERROR", format!("关闭远程文件失败：{e}")))?;
    let meta = sftp.metadata(path.to_string()).await.ok();
    Ok(SftpWriteResult {
        path: path.to_string(),
        bytes: bytes.len() as u64,
        modified: meta.and_then(|m| m.mtime).map(|v| v as i64),
    })
}

/// Helper used by tests to prepare a local file path's parent directory.
#[allow(dead_code)]
pub fn ensure_parent(path: &Path) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod text_tests {
    use super::*;

    #[test]
    fn text_encodings_roundtrip() {
        for (encoding, sample) in [
            ("utf-8", "hello 世界\nline2"),
            ("utf-8-bom", "bom text\n"),
            ("utf-16le", "utf16 little 中文"),
            ("utf-16be", "utf16 big 中文"),
        ] {
            let bytes = encode_text(sample, encoding).expect("encode");
            let (decoded, detected) = decode_text(&bytes).expect("decode");
            assert_eq!(decoded, sample);
            assert_eq!(detected, encoding);
        }
        assert!(encode_text("x", "latin1").is_err());
    }

    #[test]
    fn rejects_binary_and_invalid_utf8_text() {
        assert_eq!(decode_text(&[0, 1, 2, 3]).unwrap_err().code, "SFTP_BINARY");
        assert_eq!(decode_text(&[0xff, 0x34]).unwrap_err().code, "SFTP_ENCODING");
    }
}
