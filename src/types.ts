export type SessionKind = "ssh" | "local";
export type AuthMethod = "password" | "key";
export type ThemeId =
  | "dark"
  | "light"
  | "tokyo-night"
  | "catppuccin-mocha"
  | "nord"
  | "dracula"
  | "gruvbox"
  | "one-dark"
  | "solarized-light"
  | "seasalt-dawn";
export type ThemeMode = ThemeId;

export interface LocalShell {
  id: string;
  label: string;
  program: string;
  args: string[];
  description: string;
}

export interface AppInfo {
  version: string;
  os: string;
  arch: string;
  username: string;
  homeDir: string;
  dataDir: string;
  isWindows: boolean;
  localShells: LocalShell[];
}

export interface Profile {
  id: string;
  name: string;
  kind: SessionKind;
  group: string;
  host: string;
  port: number;
  username: string;
  authMethod: AuthMethod | "";
  privateKeyPath?: string | null;
  localShell?: string | null;
  rememberPassword: boolean;
  initialCommand?: string | null;
  hasPassword: boolean;
  hasPassphrase: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileInput {
  id?: string | null;
  name: string;
  kind: SessionKind;
  group: string;
  host: string;
  port: number;
  username: string;
  authMethod: AuthMethod;
  privateKeyPath?: string | null;
  localShell?: string | null;
  rememberPassword: boolean;
  initialCommand?: string | null;
  password?: string | null;
  passphrase?: string | null;
}

/** Effective single-attempt defaults used to prefill the connection dialog. */
export interface SessionDefaults {
  username: string;
  port: number;
  authMethod: AuthMethod;
  privateKeyPath?: string | null;
  hasPassword: boolean;
  hasPassphrase: boolean;
}

/** One authentication attempt inside a named default configuration. */
export interface SessionDefaultsAttempt {
  id: string;
  username: string;
  authMethod: AuthMethod;
  privateKeyPath?: string | null;
  hasPassword: boolean;
  hasPassphrase: boolean;
}

export interface SessionDefaultsProfile {
  id: string;
  name: string;
  port: number;
  /** Ordered authentication attempts; tried one by one until one succeeds. */
  attempts: SessionDefaultsAttempt[];
}

export interface SessionDefaultsState {
  enabled: boolean;
  activeId?: string | null;
  profiles: SessionDefaultsProfile[];
}

export interface SessionDefaultsAttemptInput {
  /** Existing attempt id when editing; null/undefined for a newly added attempt. */
  id?: string | null;
  username: string;
  authMethod: AuthMethod;
  privateKeyPath?: string | null;
  rememberPassword: boolean;
  rememberPassphrase: boolean;
  password?: string | null;
  passphrase?: string | null;
}

export interface SessionDefaultsProfileInput {
  id?: string | null;
  name: string;
  port: number;
  /** Ordered authentication attempts; tried one after another when connecting. */
  attempts: SessionDefaultsAttemptInput[];
}

export interface HostKeyInfo {
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
  status: "known" | "new" | "changed";
  knownFingerprint?: string | null;
  knownKeyType?: string | null;
}

export interface ProxyHop {
  host: string;
  port: number;
  username: string;
  identityFiles: string[];
}

export interface LocalSshRequest {
  sessionId: string;
  command: string;
}

export interface OpenSshTarget {
  matched: boolean;
  originalHost: string;
  host: string;
  port: number;
  username?: string | null;
  identityFiles: string[];
  proxyJump: ProxyHop[];
  configPath: string;
}

export interface SshConfigHostView {
  pattern: string;
  summary: string;
  connectable?: string | null;
}

export interface SshConfigMatchView {
  rule: string;
  summary: string;
}

export interface SshConfigInfo {
  path: string;
  exists: boolean;
  hosts: SshConfigHostView[];
  matches: SshConfigMatchView[];
  error?: string | null;
}

export interface ConnectRequest {
  profileId?: string;
  /** Named default configuration and attempt whose saved credentials may be used. */
  defaultConfigId?: string;
  defaultAttemptId?: string;
  kind: SessionKind;
  name?: string;
  host?: string;
  port?: number;
  username?: string;
  authMethod?: AuthMethod;
  password?: string;
  privateKeyPath?: string;
  passphrase?: string;
  trustFingerprint?: string;
  cols: number;
  rows: number;
  localShell?: string;
  initialCommand?: string;
  /** Resolved ProxyJump chain from ~/.ssh/config, hop 1 first. */
  proxyJump?: ProxyHop[];
}

export interface ConnectResponse {
  sessionId: string;
  title: string;
  hostKeyFingerprint?: string | null;
}

export interface TerminalDataEvent {
  sessionId: string;
  /** Base64 encoded raw bytes */
  data: string;
}

export interface TerminalExitEvent {
  sessionId: string;
  reason: string;
  exitCode?: number | null;
}

export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  modified?: number | null;
  permissions: string;
}

export interface SftpListing {
  path: string;
  entries: SftpEntry[];
  /** "subsystem" normally, or "exec" when the server only provides sftp-server via SSH exec. */
  mode?: "subsystem" | "exec" | null;
}

export interface SftpTransferResult {
  name: string;
  localPath: string;
  remotePath: string;
  bytes: number;
  ok: boolean;
  error?: string | null;
}

export interface SftpTextFile {
  path: string;
  content: string;
  size: number;
  modified?: number | null;
  encoding: string;
}

export interface SftpWriteResult {
  path: string;
  bytes: number;
  modified?: number | null;
}

export interface MonitorCpu {
  usagePercent: number;
  cores: number;
  model?: string | null;
}

export interface MonitorMemory {
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
  usedPercent: number;
}

export interface MonitorDisk {
  mount: string;
  filesystem: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPercent: number;
}

export interface MonitorNetwork {
  rxBytes: number;
  txBytes: number;
}

export interface MonitorProcess {
  pid: number;
  name: string;
  cpuPercent: number;
  memPercent: number;
  rssBytes: number;
}

export interface MonitorSnapshot {
  timestamp: number;
  hostname?: string | null;
  uptimeSeconds?: number | null;
  loadAvg?: number[] | null;
  cpu: MonitorCpu;
  memory: MonitorMemory;
  disks: MonitorDisk[];
  network: MonitorNetwork;
  processes: MonitorProcess[];
}

/** Connection metadata kept for reconnecting; never contains secrets. */
export interface ConnectBase {
  kind: SessionKind;
  name?: string;
  host?: string;
  port?: number;
  username?: string;
  authMethod?: AuthMethod;
  privateKeyPath?: string;
  localShell?: string;
  initialCommand?: string;
  profileId?: string;
  /** Set for ad-hoc tabs opened through a default configuration; enables multi-attempt reconnect. */
  defaultConfigId?: string;
  /** Explicit username override from user@host (preserved across attempt fallbacks and reconnect). */
  loginUsernameOverride?: string;
  /** Resolved ProxyJump chain from ~/.ssh/config kept for reconnect. */
  proxyJump?: ProxyHop[];
}

export type TabStatus = "connected" | "closed";

export interface SessionTab {
  key: string;
  sessionId: string;
  title: string;
  subtitle: string;
  kind: SessionKind;
  status: TabStatus;
  host?: string;
  port?: number;
  username?: string;
  profileId?: string;
  localShell?: string;
  exitReason?: string;
  exitCode?: number | null;
  reconnectBase?: ConnectBase;
  /** Local base shell session kept alive underneath an SSH overlay. */
  localSessionId?: string;
  localBaseTitle?: string;
  localBaseSubtitle?: string;
  /** "local": tab started as a local terminal; "fallback": lazily created after SSH exit. */
  localBaseOrigin?: "local" | "fallback";
  /** SSH session ended; tab shows its local fallback prompt, title stays and status is red. */
  sshDisconnected?: boolean;
  /** Last known remote directory of the previous SSH session (for Ctrl+Shift+R reconnect). */
  lastSshCwd?: string;
  cols: number;
  rows: number;
}

export interface Snippet {
  id: string;
  name: string;
  command: string;
}

export interface Settings {
  theme: ThemeMode;
  fontSize: number;
  fontFamily: string;
  cursorStyle: "block" | "underline" | "bar";
  cursorBlink: boolean;
  scrollback: number;
  copyOnSelect: boolean;
  confirmOnClose: boolean;
  /** Skip the first-connect host-key confirmation and trust a new server key automatically. */
  autoTrustHostKeys: boolean;
  /** Read ~/.ssh/config for host aliases, Match rules, IdentityFile and ProxyJump. */
  useOpenSshConfig: boolean;
}

export interface ToastItem {
  id: string;
  kind: "success" | "error" | "info";
  message: string;
}

export interface SecretPromptOptions {
  title: string;
  message: string;
  label: string;
  placeholder?: string;
  allowRemember: boolean;
  defaultRemember?: boolean;
  error?: string;
  isPassphrase?: boolean;
}
