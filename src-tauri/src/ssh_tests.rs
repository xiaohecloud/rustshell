use crate::sftp;
use crate::ssh::{open_ssh, probe_host_key, SshConnectParams, SshConnection};
use russh::keys::decode_secret_key;
use russh::server::{
    Auth, ChannelOpenHandle, Handler as ServerHandler, Msg, Server as _, Session,
    VerifiedPublicKey,
};
use russh::{Channel, ChannelId, ChannelMsg, Pty};
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{
    Attrs, Data, File, FileAttributes, Handle, Name, OpenFlags, Status, StatusCode,
};
use russh_sftp::server::Handler as SftpHandler;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File as StdFile, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tokio::time::timeout;
use uuid::Uuid;

const HOST_KEY: &str = "-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACCPEs1E08rzDL2Eu/N8ozgqPwvokRgawubbPOb4/55/wgAAAJhGJkdoRiZH
aAAAAAtzc2gtZWQyNTUxOQAAACCPEs1E08rzDL2Eu/N8ozgqPwvokRgawubbPOb4/55/wg
AAAECg+3APF4VQKUe99yGTO95gebeO1IlrAmLLLxXH/G2QTI8SzUTTyvMMvYS783yjOCo/
C+iRGBrC5ts85vj/nn/CAAAAE3J1c3RzaGVsbC10ZXN0LWhvc3QBAg==
-----END OPENSSH PRIVATE KEY-----";

const CLIENT_KEY: &str = "-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACDbMbbpb9SRHaODGwhy7ksLjEmLUdz1XFh5AlsbLkOKGwAAAJjxOzjC8Ts4
wgAAAAtzc2gtZWQyNTUxOQAAACDbMbbpb9SRHaODGwhy7ksLjEmLUdz1XFh5AlsbLkOKGw
AAAEA/3ItzoWKCzOWJ/7hmX74EbrpNWGQoRRTT0hjzCwUGnNsxtulv1JEdo4MbCHLuSwuM
SYtR3PVcWHkCWxsuQ4obAAAAFXJ1c3RzaGVsbC10ZXN0LWNsaWVudA==
-----END OPENSSH PRIVATE KEY-----";

const MONITOR_SAMPLE: &str = "@@HOST
prod-web-01
@@UPTIME
123456.78 2345.67
@@LOAD
0.42 0.31 0.25 1/234 5678
@@CORES
8
@@MODEL
model name	: Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz
@@STAT1
cpu  100 0 100 800 0 0 0 0 0 0
@@STAT2
cpu 200 0 200 1100 0 0 0 0 0 0
@@MEM
MemTotal:       16384000 kB
MemAvailable:    8192000 kB
SwapTotal:       4194304 kB
SwapFree:        3145728 kB
@@NET
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999999 0 0 0 0 0 0 0 999999 0 0 0 0 0 0 0
  eth0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0
@@DF
Filesystem     1024-blocks    Used Available Capacity Mounted on
/dev/vda1       104857600 52428800  52428800      50% /
@@PS
101 12.5 3.2 51200 nginx
202 40.0 20.0 102400 postgres
@@END
";

// ---------- In-process SSH server ----------

#[derive(Clone)]
struct TestSshServer {
    root: PathBuf,
    sftp_subsystem: bool,
}

impl russh::server::Server for TestSshServer {
    type Handler = TestSshHandler;

    fn new_client(&mut self, _peer: Option<SocketAddr>) -> Self::Handler {
        TestSshHandler {
            channels: HashMap::new(),
            root: self.root.clone(),
            sftp_subsystem: self.sftp_subsystem,
            shell_buf: String::new(),
            shell_channel: None,
        }
    }
}

struct TestSshHandler {
    channels: HashMap<ChannelId, Channel<Msg>>,
    root: PathBuf,
    sftp_subsystem: bool,
    shell_buf: String,
    shell_channel: Option<ChannelId>,
}

impl ServerHandler for TestSshHandler {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        Ok(if user == "tester" && password == "secret" {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn auth_publickey(
        &mut self,
        user: &str,
        key: VerifiedPublicKey<'_>,
    ) -> Result<Auth, Self::Error> {
        let allowed = decode_secret_key(CLIENT_KEY, None)
            .expect("client test key")
            .public_key()
            .key_data()
            .clone();
        Ok(if user == "tester" && key.public_key.key_data() == &allowed {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn channel_open_session(
        &mut self,
        channel: Channel<Msg>,
        reply: ChannelOpenHandle,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.channels.insert(channel.id(), channel);
        reply.accept().await;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn pty_request(
        &mut self,
        channel: ChannelId,
        _term: &str,
        _col_width: u32,
        _row_height: u32,
        _pix_width: u32,
        _pix_height: u32,
        _modes: &[(Pty, u32)],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.shell_channel = Some(channel);
        session.channel_success(channel)?;
        session.data(channel, b"test-shell$ ".to_vec())?;
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        // Only the shell channel is driven by this callback; SFTP channel data is handled by russh-sftp.
        if self.shell_channel != Some(channel) {
            return Ok(());
        }
        for ch in String::from_utf8_lossy(data).chars() {
            if ch == '\r' || ch == '\n' {
                let line = self.shell_buf.trim().to_string();
                self.shell_buf.clear();
                if line == "exit" {
                    session.data(channel, b"goodbye\r\n".to_vec())?;
                    session.exit_status_request(channel, 0)?;
                    session.eof(channel)?;
                    session.close(channel)?;
                } else {
                    let reply = format!("echo:{line}\r\ntest-shell$ ");
                    session.data(channel, reply.into_bytes())?;
                }
            } else {
                self.shell_buf.push(ch);
            }
        }
        Ok(())
    }

    async fn subsystem_request(
        &mut self,
        channel_id: ChannelId,
        name: &str,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        if name == "sftp" && self.sftp_subsystem {
            if let Some(channel) = self.channels.remove(&channel_id) {
                session.channel_success(channel_id)?;
                let handler = TestSftp::new(self.root.clone());
                russh_sftp::server::run(channel.into_stream(), handler).await;
            } else {
                session.channel_failure(channel_id)?;
            }
        } else {
            session.channel_failure(channel_id)?;
        }
        Ok(())
    }

    async fn exec_request(
        &mut self,
        channel_id: ChannelId,
        _data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        // Diagnostic exec command used by the monitor module: return a fixed snapshot.
        if String::from_utf8_lossy(_data).contains("@@HOST") {
            if self.channels.remove(&channel_id).is_some() {
                session.channel_success(channel_id)?;
                session.data(channel_id, MONITOR_SAMPLE.as_bytes().to_vec())?;
                session.exit_status_request(channel_id, 0)?;
                session.eof(channel_id)?;
                session.close(channel_id)?;
            } else {
                session.channel_failure(channel_id)?;
            }
            return Ok(());
        }
        // Simulate SSH servers where the SFTP subsystem is disabled, but the
        // sftp-server binary can still be started through an exec channel.
        if !self.sftp_subsystem {
            if let Some(channel) = self.channels.remove(&channel_id) {
                session.channel_success(channel_id)?;
                let handler = TestSftp::new(self.root.clone());
                russh_sftp::server::run(channel.into_stream(), handler).await;
            } else {
                session.channel_failure(channel_id)?;
            }
        } else {
            session.channel_failure(channel_id)?;
        }
        Ok(())
    }
}

// ---------- In-process SFTP server backed by a real temp directory ----------

struct TestSftp {
    root: PathBuf,
    next_handle: u64,
    files: HashMap<String, StdFile>,
    dirs: HashMap<String, Vec<File>>,
    served: HashSet<String>,
}

fn sftp_ok(id: u32) -> Status {
    Status {
        id,
        status_code: StatusCode::Ok,
        error_message: "Ok".to_string(),
        language_tag: "en-US".to_string(),
    }
}

fn io_status(err: &std::io::Error) -> StatusCode {
    match err.kind() {
        std::io::ErrorKind::NotFound => StatusCode::NoSuchFile,
        std::io::ErrorKind::PermissionDenied => StatusCode::PermissionDenied,
        _ => StatusCode::Failure,
    }
}

fn unix_secs(t: Result<SystemTime, std::io::Error>) -> Option<u32> {
    t.ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as u32)
}

fn attrs_for(meta: &fs::Metadata) -> FileAttributes {
    let mut attrs = FileAttributes::default();
    attrs.size = Some(meta.len());
    attrs.uid = Some(0);
    attrs.gid = Some(0);
    attrs.mtime = unix_secs(meta.modified());
    attrs.atime = unix_secs(meta.accessed());
    attrs.permissions = Some(if meta.file_type().is_symlink() {
        0o120777
    } else if meta.is_dir() {
        0o040755
    } else {
        0o100644
    });
    attrs
}

impl TestSftp {
    fn new(root: PathBuf) -> Self {
        Self {
            root,
            next_handle: 1,
            files: HashMap::new(),
            dirs: HashMap::new(),
            served: HashSet::new(),
        }
    }

    fn virtual_path(input: &str) -> String {
        let mut parts: Vec<&str> = Vec::new();
        for segment in input.split('/') {
            match segment {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                other => parts.push(other),
            }
        }
        format!("/{}", parts.join("/"))
    }

    fn real_path(&self, input: &str) -> PathBuf {
        let v = Self::virtual_path(input);
        if v == "/" {
            self.root.clone()
        } else {
            self.root.join(v.trim_start_matches('/'))
        }
    }

    fn alloc(&mut self, prefix: &str) -> String {
        let id = self.next_handle;
        self.next_handle += 1;
        format!("{prefix}{id}")
    }
}

impl SftpHandler for TestSftp {
    type Error = StatusCode;

    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }

    async fn realpath(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Name, Self::Error> {
        let requested = path.clone();
        let v = Self::virtual_path(&requested);
        Ok(Name {
            id,
            files: vec![File::dummy(v)],
        })
    }

    async fn opendir(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Handle, Self::Error> {
        let real = self.real_path(&path);
        let mut files = Vec::new();
        let entries = fs::read_dir(&real).map_err(|e| io_status(&e))?;
        for entry in entries {
            let entry = entry.map_err(|e| io_status(&e))?;
            let meta = fs::symlink_metadata(entry.path()).map_err(|e| io_status(&e))?;
            let name = entry.file_name().to_string_lossy().to_string();
            files.push(File::new(name, attrs_for(&meta)));
        }
        let handle = self.alloc("d");
        self.dirs.insert(handle.clone(), files);
        Ok(Handle {
            id,
            handle: handle.into(),
        })
    }

    async fn readdir(&mut self, id: u32, handle: russh_sftp::protocol::SftpHandle) -> Result<Name, Self::Error> {
        let key = String::from_utf8_lossy(handle.as_bytes()).to_string();
        if self.served.contains(&key) {
            return Err(StatusCode::Eof);
        }
        let Some(files) = self.dirs.get(&key) else {
            return Err(StatusCode::Failure);
        };
        self.served.insert(key);
        Ok(Name {
            id,
            files: files.clone(),
        })
    }

    async fn close(&mut self, id: u32, handle: russh_sftp::protocol::SftpHandle) -> Result<Status, Self::Error> {
        let key = String::from_utf8_lossy(handle.as_bytes()).to_string();
        self.files.remove(&key);
        self.dirs.remove(&key);
        self.served.remove(&key);
        Ok(sftp_ok(id))
    }

    async fn stat(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Attrs, Self::Error> {
        let real = self.real_path(&path);
        let meta = fs::metadata(&real).map_err(|e| io_status(&e))?;
        Ok(Attrs {
            id,
            attrs: attrs_for(&meta),
        })
    }

    async fn lstat(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Attrs, Self::Error> {
        let real = self.real_path(&path);
        let meta = fs::symlink_metadata(&real).map_err(|e| io_status(&e))?;
        Ok(Attrs {
            id,
            attrs: attrs_for(&meta),
        })
    }

    async fn open(
        &mut self,
        id: u32,
        filename: russh_sftp::protocol::SftpString,
        pflags: OpenFlags,
        _attrs: FileAttributes,
    ) -> Result<Handle, Self::Error> {
        let real = self.real_path(&filename);
        let options: OpenOptions = pflags.into();
        let mut file = options.open(&real).map_err(|e| io_status(&e))?;
        let _ = file.flush();
        let handle = self.alloc("f");
        self.files.insert(handle.clone(), file);
        Ok(Handle {
            id,
            handle: handle.into(),
        })
    }

    async fn read(
        &mut self,
        id: u32,
        handle: russh_sftp::protocol::SftpHandle,
        offset: u64,
        len: u32,
    ) -> Result<Data, Self::Error> {
        let key = String::from_utf8_lossy(handle.as_bytes()).to_string();
        let Some(file) = self.files.get_mut(&key) else {
            return Err(StatusCode::Failure);
        };
        file.seek(SeekFrom::Start(offset)).map_err(|e| io_status(&e))?;
        let mut buf = vec![0u8; len as usize];
        let n = file.read(&mut buf).map_err(|e| io_status(&e))?;
        if n == 0 {
            return Err(StatusCode::Eof);
        }
        buf.truncate(n);
        Ok(Data { id, data: buf })
    }

    async fn write(
        &mut self,
        id: u32,
        handle: russh_sftp::protocol::SftpHandle,
        offset: u64,
        data: Vec<u8>,
    ) -> Result<Status, Self::Error> {
        let key = String::from_utf8_lossy(handle.as_bytes()).to_string();
        let Some(file) = self.files.get_mut(&key) else {
            return Err(StatusCode::Failure);
        };
        file.seek(SeekFrom::Start(offset)).map_err(|e| io_status(&e))?;
        file.write_all(&data).map_err(|e| io_status(&e))?;
        file.flush().map_err(|e| io_status(&e))?;
        Ok(sftp_ok(id))
    }

    async fn mkdir(
        &mut self,
        id: u32,
        path: russh_sftp::protocol::SftpString,
        _attrs: FileAttributes,
    ) -> Result<Status, Self::Error> {
        let real = self.real_path(&path);
        fs::create_dir(&real).map_err(|e| io_status(&e))?;
        Ok(sftp_ok(id))
    }

    async fn rmdir(&mut self, id: u32, path: russh_sftp::protocol::SftpString) -> Result<Status, Self::Error> {
        let real = self.real_path(&path);
        fs::remove_dir(&real).map_err(|e| io_status(&e))?;
        Ok(sftp_ok(id))
    }

    async fn remove(&mut self, id: u32, filename: russh_sftp::protocol::SftpString) -> Result<Status, Self::Error> {
        let real = self.real_path(&filename);
        fs::remove_file(&real).map_err(|e| io_status(&e))?;
        Ok(sftp_ok(id))
    }

    async fn rename(
        &mut self,
        id: u32,
        oldpath: russh_sftp::protocol::SftpString,
        newpath: russh_sftp::protocol::SftpString,
    ) -> Result<Status, Self::Error> {
        fs::rename(
            self.real_path(&oldpath),
            self.real_path(&newpath),
        )
        .map_err(|e| io_status(&e))?;
        Ok(sftp_ok(id))
    }

}

// ---------- Test harness ----------

struct TestEnv {
    root: PathBuf,
    port: u16,
    server_task: JoinHandle<()>,
}

impl TestEnv {
    async fn start() -> Self {
        Self::start_with_sftp_subsystem(true).await
    }

    async fn start_with_sftp_subsystem(sftp_subsystem: bool) -> Self {
        let base = std::env::temp_dir().join(format!("rustshell-it-{}", Uuid::new_v4()));
        let root = base.join("remote");
        fs::create_dir_all(root.join("sub")).expect("create remote root");
        fs::write(root.join("Welcome.txt"), b"hello from test server\n").expect("seed file");
        fs::write(root.join("sub").join("child.txt"), b"child\n").expect("seed child");

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().expect("local addr").port();
        let config = Arc::new(russh::server::Config {
            keys: vec![decode_secret_key(HOST_KEY, None).expect("host key")],
            auth_rejection_time: Duration::from_millis(5),
            auth_rejection_time_initial: Some(Duration::ZERO),
            inactivity_timeout: None,
            ..Default::default()
        });
        let mut server = TestSshServer { root: root.clone(), sftp_subsystem };
        let server_task = tokio::spawn(async move {
            let _ = server.run_on_socket(config, &listener).await;
        });
        // Give the accept loop a moment to start.
        tokio::time::sleep(Duration::from_millis(60)).await;
        Self {
            root: base,
            port,
            server_task,
        }
    }

    fn params(&self, trust: Option<&str>) -> SshConnectParams {
        SshConnectParams {
            host: "127.0.0.1".to_string(),
            port: self.port,
            username: "tester".to_string(),
            auth_method: "password".to_string(),
            password: Some("secret".to_string()),
            private_key_path: None,
            passphrase: None,
            cols: 96,
            rows: 30,
            trust_fingerprint: trust.map(str::to_string),
            known_fingerprint: None,
            proxy_jump: Vec::new(),
        }
    }
}

impl Drop for TestEnv {
    fn drop(&mut self) {
        self.server_task.abort();
        let _ = fs::remove_dir_all(&self.root);
    }
}

async fn read_until(read_half: &mut russh::ChannelReadHalf, needle: &str) -> String {
    let mut acc = String::new();
    let deadline = Instant::now() + Duration::from_secs(6);
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        assert!(
            !remaining.is_zero(),
            "timed out waiting for {needle:?}; collected: {acc:?}"
        );
        match timeout(remaining, read_half.wait()).await {
            Ok(Some(ChannelMsg::Data { data })) => {
                acc.push_str(&String::from_utf8_lossy(&data));
                if acc.contains(needle) {
                    return acc;
                }
            }
            Ok(Some(ChannelMsg::Eof)) | Ok(Some(ChannelMsg::Close)) | Ok(None) => {
                panic!("channel closed while waiting for {needle:?}; collected: {acc:?}");
            }
            Ok(Some(_)) => {}
            Err(_) => panic!("timed out waiting for {needle:?}; collected: {acc:?}"),
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ssh_host_key_auth_shell_and_sftp_roundtrip() {
    let env = TestEnv::start().await;

    // 1. Host key probe returns a SHA256 fingerprint and matches the server key.
    let key = probe_host_key("127.0.0.1", env.port, &[]).await.expect("probe");
    assert_eq!(key.key_type, "ssh-ed25519");
    assert!(key.fingerprint.starts_with("SHA256:"), "fingerprint: {}", key.fingerprint);

    // 2. An untrusted host key is rejected with a dedicated error code.
    let err = match open_ssh(env.params(None)).await {
        Ok(_) => panic!("connection without trust must be rejected"),
        Err(err) => err,
    };
    assert_eq!(err.code, "HOST_KEY_UNTRUSTED", "message: {}", err.message);
    assert!(err.message.contains(&key.fingerprint));

    // 3. A wrong explicit trust fingerprint is rejected too.
    let err = match open_ssh(env.params(Some("SHA256:definitely-wrong"))).await {
        Ok(_) => panic!("connection with a wrong fingerprint must be rejected"),
        Err(err) => err,
    };
    assert_eq!(err.code, "HOST_KEY_UNTRUSTED");

    // 4. Wrong password yields AUTH_FAILED.
    let mut bad = env.params(Some(&key.fingerprint));
    bad.password = Some("nope".to_string());
    let err = match open_ssh(bad).await {
        Ok(_) => panic!("wrong password must fail"),
        Err(err) => err,
    };
    assert_eq!(err.code, "AUTH_FAILED", "message: {}", err.message);

    // 5. Missing password yields AUTH_REQUIRED.
    let mut missing = env.params(Some(&key.fingerprint));
    missing.password = None;
    let err = match open_ssh(missing).await {
        Ok(_) => panic!("missing password must be reported"),
        Err(err) => err,
    };
    assert_eq!(err.code, "AUTH_REQUIRED", "message: {}", err.message);

    // 6. Correct password + trusted fingerprint opens a shell channel.
    let conn: SshConnection = open_ssh(env.params(Some(&key.fingerprint)))
        .await
        .expect("ssh connect");
    assert_eq!(conn.server_key.fingerprint, key.fingerprint);
    let SshConnection {
        handle,
        mut read_half,
        writer,
        ..
    } = conn;

    let prompt = read_until(&mut read_half, "test-shell$ ").await;
    assert!(prompt.contains("test-shell$"));

    writer
        .data_bytes(b"ping RUSTSHELL\r".to_vec())
        .await
        .expect("send shell input");
    let output = read_until(&mut read_half, "echo:ping RUSTSHELL").await;
    assert!(output.contains("echo:ping RUSTSHELL"));

    writer
        .window_change(120, 40, 0, 0)
        .await
        .expect("resize channel");

    // 7. Open an SFTP subsystem on a second channel and exercise file operations.
    let channel = handle.channel_open_session().await.expect("open sftp channel");
    channel
        .request_subsystem(true, "sftp")
        .await
        .expect("request sftp subsystem");
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .expect("init sftp session");

    let root_listing = sftp::list_dir(&sftp, ".").await.expect("list root");
    assert_eq!(root_listing.path, "/");
    let names: Vec<&str> = root_listing.entries.iter().map(|e| e.name.as_str()).collect();
    assert!(names.contains(&"Welcome.txt"), "entries: {names:?}");
    assert!(names.contains(&"sub"), "entries: {names:?}");
    let sub = root_listing.entries.iter().find(|e| e.name == "sub").expect("sub entry");
    assert!(sub.is_dir);
    assert_eq!(sub.permissions, "drwxr-xr-x");

    // Prepare local files for upload.
    let local_base = env.root.join("local");
    let local_upload_dir = local_base.join("upload-dir");
    fs::create_dir_all(local_upload_dir.join("nested")).expect("local dirs");
    let upload_file = local_base.join("upload.txt");
    let payload = "uploaded payload 你好\nline two\n";
    fs::write(&upload_file, payload.as_bytes()).expect("write local upload");
    fs::write(local_upload_dir.join("a.txt"), b"aaa").expect("write nested a");
    fs::write(local_upload_dir.join("nested").join("b.txt"), b"bbbb").expect("write nested b");

    sftp::make_dir(&sftp, "/created").await.expect("mkdir");
    let upload_results = sftp::upload_paths(
        &sftp,
        vec![
            upload_file.to_string_lossy().to_string(),
            local_upload_dir.to_string_lossy().to_string(),
        ],
        "/created",
    )
    .await;
    assert_eq!(upload_results.len(), 2);
    for result in &upload_results {
        assert!(result.ok, "upload failed: {:?} -> {:?}", result.name, result.error);
    }
    assert_eq!(upload_results[0].bytes as usize, payload.len());

    let listing = sftp::list_dir(&sftp, "/created").await.expect("list created");
    let names: Vec<&str> = listing.entries.iter().map(|e| e.name.as_str()).collect();
    assert!(names.contains(&"upload.txt"), "entries: {names:?}");
    assert!(names.contains(&"upload-dir"), "entries: {names:?}");
    let uploaded_entry = listing.entries.iter().find(|e| e.name == "upload.txt").expect("upload entry");
    assert_eq!(uploaded_entry.size, payload.len() as u64);
    assert_eq!(uploaded_entry.permissions, "-rw-r--r--");
    let uploaded_dir = listing.entries.iter().find(|e| e.name == "upload-dir").expect("upload dir");
    assert!(uploaded_dir.is_dir);

    // Recursive folder upload produced nested files.
    let nested = sftp::list_dir(&sftp, "/created/upload-dir/nested").await.expect("list nested");
    assert_eq!(nested.entries.len(), 1);
    assert_eq!(nested.entries[0].name, "b.txt");
    assert_eq!(nested.entries[0].size, 4);

    // Download a single file.
    let downloaded_file = local_base.join("downloaded.txt");
    let bytes = sftp::download_path(&sftp, "/created/upload.txt", &downloaded_file.to_string_lossy())
        .await
        .expect("download file");
    assert_eq!(bytes as usize, payload.len());
    assert_eq!(fs::read_to_string(&downloaded_file).expect("read downloaded"), payload);

    // Download a directory recursively (save dialog picks an existing folder).
    let download_dir = local_base.join("download-folder");
    fs::create_dir_all(&download_dir).expect("download dir");
    let bytes = sftp::download_path(&sftp, "/created/upload-dir", &download_dir.to_string_lossy())
        .await
        .expect("download folder");
    let downloaded_a = download_dir.join("upload-dir").join("a.txt");
    let downloaded_b = download_dir.join("upload-dir").join("nested").join("b.txt");
    assert_eq!(fs::read(&downloaded_a).expect("read a"), b"aaa");
    assert_eq!(fs::read(&downloaded_b).expect("read b"), b"bbbb");
    assert!(bytes >= 7);

    // Rename and verify.
    sftp::rename(&sftp, "/created/upload.txt", "/created/renamed.txt")
        .await
        .expect("rename");
    let listing = sftp::list_dir(&sftp, "/created").await.expect("list after rename");
    let names: Vec<&str> = listing.entries.iter().map(|e| e.name.as_str()).collect();
    assert!(names.contains(&"renamed.txt"), "entries: {names:?}");
    assert!(!names.contains(&"upload.txt"), "entries: {names:?}");

    // Recursive delete of a non-empty folder.
    sftp::delete_path(&sftp, "/created").await.expect("recursive delete");
    assert!(sftp::list_dir(&sftp, "/created").await.is_err());
    let root_after = sftp::list_dir(&sftp, "/").await.expect("list root after delete");
    assert!(root_after.entries.iter().any(|e| e.name == "Welcome.txt"));

    let _ = sftp.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn sftp_exec_fallback_when_subsystem_disabled() {
    let env = TestEnv::start_with_sftp_subsystem(false).await;
    let key = probe_host_key("127.0.0.1", env.port, &[]).await.expect("probe");
    let conn = open_ssh(env.params(Some(&key.fingerprint)))
        .await
        .expect("connect with subsystem disabled");
    let backend = crate::sessions::open_sftp_backend(&conn.handle)
        .await
        .expect("sftp exec fallback");
    assert_eq!(backend.mode, crate::sessions::SftpMode::Exec);
    let listing = sftp::list_dir(&backend.session, "/")
        .await
        .expect("list root through exec fallback");
    assert!(listing.entries.iter().any(|e| e.name == "Welcome.txt"));
    let sub = listing.entries.iter().find(|e| e.name == "sub").expect("sub");
    assert!(sub.is_dir);
    let _ = backend.session.close().await;
}

struct SilentEvents;

impl crate::sessions::SessionEvents for SilentEvents {
    fn terminal_data(&self, _session_id: &str, _data: &[u8]) {}
    fn terminal_exit(&self, _session_id: &str, _reason: &str, _exit_code: Option<i32>) {}
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn monitor_snapshot_collects_over_ssh_exec() {
    let env = TestEnv::start().await;
    let key = probe_host_key("127.0.0.1", env.port, &[]).await.expect("probe");
    let manager = Arc::new(crate::sessions::SessionManager::new(Arc::new(SilentEvents)));
    let outcome = manager
        .connect_ssh(env.params(Some(&key.fingerprint)), "monitor-test".to_string(), None)
        .await
        .expect("connect for monitor");
    let snapshot = crate::monitor::fetch_snapshot(&manager, &outcome.response.session_id)
        .await
        .expect("monitor snapshot");
    assert_eq!(snapshot.hostname.as_deref(), Some("prod-web-01"));
    assert_eq!(snapshot.cpu.cores, 8);
    assert_eq!(snapshot.cpu.usage_percent, 40.0);
    assert_eq!(snapshot.memory.total_bytes, 16_384_000 * 1024);
    assert_eq!(snapshot.network.rx_bytes, 1000);
    assert_eq!(snapshot.network.tx_bytes, 2000);
    assert!(snapshot.processes.iter().any(|p| p.name == "postgres"));
    manager.close(&outcome.response.session_id);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ssh_publickey_auth_works() {
    let env = TestEnv::start().await;
    let key = probe_host_key("127.0.0.1", env.port, &[]).await.expect("probe");

    let key_path = env.root.join("id_ed25519_test");
    fs::write(&key_path, CLIENT_KEY).expect("write client key");

    let mut params = env.params(Some(&key.fingerprint));
    params.auth_method = "key".to_string();
    params.password = None;
    params.private_key_path = Some(key_path.to_string_lossy().to_string());

    let conn = open_ssh(params).await.expect("publickey connect");
    let SshConnection {
        handle,
        mut read_half,
        writer,
        ..
    } = conn;
    let prompt = read_until(&mut read_half, "test-shell$ ").await;
    assert!(prompt.contains("test-shell$"));
    writer
        .data_bytes(b"exit\r".to_vec())
        .await
        .expect("send exit");
    let output = read_until(&mut read_half, "goodbye").await;
    assert!(output.contains("goodbye"));
    let _ = handle;

    // Missing key file is reported as KEY_ERROR.
    let mut params = env.params(Some(&key.fingerprint));
    params.auth_method = "key".to_string();
    params.password = None;
    params.private_key_path = Some(env.root.join("does-not-exist").to_string_lossy().to_string());
    let err = match open_ssh(params).await {
        Ok(_) => panic!("missing key must fail"),
        Err(err) => err,
    };
    assert_eq!(err.code, "KEY_ERROR", "message: {}", err.message);
}
