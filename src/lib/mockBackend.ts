import type {
  AppInfo,
  ConnectRequest,
  HostKeyInfo,
  LocalShell,
  Profile,
  ProfileInput,
  MonitorProcess,
  LocalSshRequest,
  MonitorSnapshot,
  OpenSshTarget,
  ProxyHop,
  SessionDefaultsAttempt,
  SessionDefaultsProfile,
  SessionDefaultsProfileInput,
  SessionDefaultsState,
  SftpEntry,
  SshConfigInfo,
  SftpListing,
  SftpTextFile,
  SftpTransferResult,
  SftpWriteResult,
  TerminalDataEvent,
  TerminalExitEvent,
} from "../types";
import { BackendError, type Backend } from "./backend";
import { fileName, joinRemote, parentRemote } from "./utils";

const PROFILE_KEY = "rustshell.mock.profiles.v1";
const KNOWN_HOST_KEY = "rustshell.mock.knownHosts.v1";
const DEFAULTS_KEY = "rustshell.mock.defaults.v3";
const LEGACY_V2_DEFAULTS_KEY = "rustshell.mock.defaults.v2";
const LEGACY_DEFAULTS_KEY = "rustshell.mock.defaults.v1";

interface MockProfile extends Profile {
  secret?: string;
  passphrase?: string;
}

interface KnownHost {
  keyType: string;
  fingerprint: string;
}

interface MockDefaultsAttempt extends SessionDefaultsAttempt {
  secret?: string;
  passphrase?: string;
}

interface MockDefaultsProfile {
  id: string;
  name: string;
  port: number;
  attempts: MockDefaultsAttempt[];
}

interface MockDefaultsState {
  enabled: boolean;
  activeId?: string | null;
  profiles: MockDefaultsProfile[];
}

interface LegacyProfileV2 {
  id?: string;
  name?: string;
  username?: string;
  port?: number;
  authMethod?: string;
  privateKeyPath?: string | null;
  hasPassword?: boolean;
  hasPassphrase?: boolean;
  secret?: string;
  passphrase?: string;
}

interface LegacyDefaultsV2 {
  enabled?: boolean;
  activeId?: string | null;
  profiles?: LegacyProfileV2[];
}

interface LegacyMockDefaults {
  username?: string;
  port?: number;
  authMethod?: string;
  privateKeyPath?: string | null;
  hasPassword?: boolean;
  hasPassphrase?: boolean;
  secret?: string;
  passphrase?: string;
}

interface MockSession {
  id: string;
  kind: "ssh" | "local";
  host: string;
  username: string;
  prompt: string;
  pwd: string;
  home: string;
  isSsh: boolean;
  buffer: string;
  closed: boolean;
  started: boolean;
  timers: number[];
}

type VNode =
  | { type: "dir"; mtime: number; children: Record<string, VNode> }
  | { type: "file"; size: number; mtime: number; text?: string };

const LOCAL_SHELLS: LocalShell[] = [
  { id: "mock-powershell", label: "Windows PowerShell", program: "powershell.exe", args: ["-NoLogo"], description: "Windows 自带 PowerShell（演示）" },
  { id: "mock-cmd", label: "命令提示符 (CMD)", program: "cmd.exe", args: [], description: "Windows 命令提示符（演示）" },
  { id: "mock-bash", label: "Git Bash", program: "bash.exe", args: ["--login", "-i"], description: "Git for Windows 附带的 Bash（演示）" },
];

const APP_INFO: AppInfo = {
  version: "0.1.0",
  os: "windows",
  arch: "x86_64",
  username: "demo",
  homeDir: "C:\\Users\\demo",
  dataDir: "C:\\Users\\demo\\AppData\\Roaming\\com.rustshell.desktop",
  isWindows: true,
  localShells: LOCAL_SHELLS,
};

const dataHandlers = new Set<(event: TerminalDataEvent) => void>();
const exitHandlers = new Set<(event: TerminalExitEvent) => void>();
const sessions = new Map<string, MockSession>();
const fsRoots = new Map<string, VNode>();
let memoryClipboard = "";

function uid(prefix: string): string {
  return prefix + "-" + Math.random().toString(36).slice(2, 10);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage may be unavailable; preview state stays in memory.
  }
}

function fakeFingerprint(host: string, salt = "v1"): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let seed = 2166136261;
  const input = salt + "|" + host.toLowerCase();
  for (let i = 0; i < input.length; i += 1) {
    seed ^= input.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  let out = "";
  for (let i = 0; i < 43; i += 1) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed = Math.imul(seed, 2654435761) >>> 0;
    out += alphabet[seed % 64];
  }
  return "SHA256:" + out;
}

function seedProfiles(): MockProfile[] {
  const now = new Date().toISOString();
  const base = { createdAt: now, updatedAt: now, group: "", host: "", port: 22, username: "", authMethod: "password" as const, initialCommand: null, privateKeyPath: null, localShell: null, rememberPassword: false, hasPassword: false, hasPassphrase: false };
  return [
    { ...base, id: "demo-prod-web", name: "生产环境 · Web", kind: "ssh", group: "生产环境", host: "prod-web-01.example.com", port: 22, username: "deploy", authMethod: "key", privateKeyPath: "C:\\Users\\demo\\.ssh\\id_ed25519", rememberPassword: true, hasPassphrase: true, passphrase: "demo", secret: undefined, initialCommand: null },
    { ...base, id: "demo-prod-db", name: "数据库主库", kind: "ssh", group: "生产环境", host: "10.20.30.41", port: 22, username: "dba", authMethod: "password", rememberPassword: true, hasPassword: true, secret: "demo" },
    { ...base, id: "demo-test-api", name: "测试环境 · API", kind: "ssh", group: "开发测试", host: "test-api.internal", port: 2222, username: "developer", authMethod: "password", rememberPassword: false, hasPassword: false },
    { ...base, id: "demo-homelab", name: "家庭实验室", kind: "ssh", group: "开发测试", host: "192.168.1.20", port: 22, username: "admin", authMethod: "key", privateKeyPath: "C:\\Users\\demo\\.ssh\\homelab", rememberPassword: false },
    { ...base, id: "demo-ci", name: "Build Runner", kind: "ssh", group: "开发测试", host: "ci.example.com", port: 22, username: "runner", authMethod: "password", rememberPassword: true, hasPassword: true, secret: "demo" },
    { ...base, id: "demo-local-ps", name: "Windows PowerShell", kind: "local", group: "本地终端", localShell: "mock-powershell", authMethod: "" },
  ];
}

function loadProfiles(): MockProfile[] {
  const stored = loadJson<MockProfile[] | null>(PROFILE_KEY, null);
  if (stored && Array.isArray(stored) && stored.length > 0) return stored;
  const seeded = seedProfiles();
  saveJson(PROFILE_KEY, seeded);
  return seeded;
}

let profiles: MockProfile[] = loadProfiles();

function loadKnownHosts(): Record<string, KnownHost> {
  const stored = loadJson<Record<string, KnownHost> | null>(KNOWN_HOST_KEY, null);
  if (stored) return stored;
  const seeded: Record<string, KnownHost> = {
    "10.20.30.41:22": { keyType: "ssh-ed25519", fingerprint: fakeFingerprint("10.20.30.41") },
    "ci.example.com:22": { keyType: "ssh-ed25519", fingerprint: fakeFingerprint("ci.example.com") },
  };
  saveJson(KNOWN_HOST_KEY, seeded);
  return seeded;
}

let knownHosts: Record<string, KnownHost> = loadKnownHosts();

function legacyAttempt(profile: LegacyProfileV2): MockDefaultsProfile | null {
  const username = (profile.username ?? "").trim();
  if (!username) return null;
  const isKey = profile.authMethod === "key";
  return {
    id: profile.id || uid("cfg"),
    name: (profile.name ?? "").trim() || "配置1",
    port: profile.port || 22,
    attempts: [
      {
        id: uid("att"),
        username,
        authMethod: isKey ? "key" : "password",
        privateKeyPath: isKey ? profile.privateKeyPath ?? null : null,
        hasPassword: !isKey && Boolean(profile.hasPassword),
        hasPassphrase: isKey && Boolean(profile.hasPassphrase),
        secret: !isKey ? profile.secret : undefined,
        passphrase: isKey ? profile.passphrase : undefined,
      },
    ],
  };
}

function normalizeMockDefaults(state: MockDefaultsState): MockDefaultsState {
  const profiles = (state.profiles ?? []).map((p) => ({
    ...p,
    port: p.port || 22,
    attempts: (p.attempts ?? []).map((a) => ({
      ...a,
      hasPassword: a.authMethod !== "key" && Boolean(a.hasPassword),
      hasPassphrase: a.authMethod === "key" && Boolean(a.hasPassphrase),
    })),
  }));
  const validActive = state.activeId && profiles.some((p) => p.id === state.activeId) ? state.activeId : profiles[0]?.id ?? null;
  return { enabled: state.enabled !== false, activeId: validActive, profiles };
}

function loadDefaultsState(): MockDefaultsState {
  const stored = loadJson<MockDefaultsState | null>(DEFAULTS_KEY, null);
  if (stored && typeof stored === "object" && Array.isArray(stored.profiles)) {
    return normalizeMockDefaults(stored);
  }
  // Migrate named single-auth configurations from the earlier preview format (v2).
  const legacyV2 = loadJson<LegacyDefaultsV2 | null>(LEGACY_V2_DEFAULTS_KEY, null);
  if (legacyV2 && Array.isArray(legacyV2.profiles)) {
    const profiles = legacyV2.profiles.map(legacyAttempt).filter((p): p is MockDefaultsProfile => p !== null);
    if (profiles.length > 0) {
      const migrated = normalizeMockDefaults({ enabled: legacyV2.enabled !== false, activeId: legacyV2.activeId ?? null, profiles });
      saveJson(DEFAULTS_KEY, migrated);
      return migrated;
    }
  }
  // Migrate the earliest single-config preview state (v1).
  const legacy = loadJson<LegacyMockDefaults | null>(LEGACY_DEFAULTS_KEY, null);
  if (legacy && typeof legacy === "object" && typeof legacy.username === "string" && legacy.username.trim()) {
    const id = "cfg-migrated";
    const profile = legacyAttempt({ id, name: "配置1", username: legacy.username, port: legacy.port, authMethod: legacy.authMethod, privateKeyPath: legacy.privateKeyPath, hasPassword: legacy.hasPassword, hasPassphrase: legacy.hasPassphrase, secret: legacy.secret, passphrase: legacy.passphrase });
    if (profile) {
      const migrated = normalizeMockDefaults({ enabled: true, activeId: id, profiles: [profile] });
      saveJson(DEFAULTS_KEY, migrated);
      return migrated;
    }
  }
  // Preview-only demo configurations: "配置1" has three ordered attempts;
  // "配置2" is a single password attempt. The first config is active by default.
  const seeded: MockDefaultsState = {
    enabled: true,
    activeId: "cfg-root-key",
    profiles: [
      {
        id: "cfg-root-key",
        name: "配置1",
        port: 22,
        attempts: [
          {
            id: "att-root-key",
            username: "root",
            authMethod: "key",
            privateKeyPath: "C:\\Users\\demo\\.ssh\\id_ed25519",
            hasPassword: false,
            hasPassphrase: true,
            passphrase: "demo",
          },
          {
            id: "att-root-password",
            username: "root",
            authMethod: "password",
            privateKeyPath: null,
            hasPassword: true,
            hasPassphrase: false,
            secret: "demo",
          },
          {
            id: "att-deploy-key",
            username: "deploy",
            authMethod: "key",
            privateKeyPath: "C:\\Users\\demo\\.ssh\\id_rsa_deploy",
            hasPassword: false,
            hasPassphrase: false,
          },
        ],
      },
      {
        id: "cfg-ops-password",
        name: "配置2",
        port: 2222,
        attempts: [
          {
            id: "att-ops-password",
            username: "ops",
            authMethod: "password",
            privateKeyPath: null,
            hasPassword: true,
            hasPassphrase: false,
            secret: "demo",
          },
        ],
      },
    ],
  };
  saveJson(DEFAULTS_KEY, seeded);
  return seeded;
}

let mockDefaultsState: MockDefaultsState = loadDefaultsState();

function publicDefaultsAttempt(a: MockDefaultsAttempt): SessionDefaultsAttempt {
  const { secret: _secret, passphrase: _passphrase, ...rest } = a;
  return rest;
}

function publicDefaultsProfile(p: MockDefaultsProfile): SessionDefaultsProfile {
  return { id: p.id, name: p.name, port: p.port, attempts: p.attempts.map(publicDefaultsAttempt) };
}

function publicDefaultsState(state: MockDefaultsState): SessionDefaultsState {
  return {
    enabled: state.enabled,
    activeId: state.activeId ?? null,
    profiles: state.profiles.map(publicDefaultsProfile),
  };
}

function persistDefaultsState(): void {
  saveJson(DEFAULTS_KEY, mockDefaultsState);
}

function hostKey(host: string, port: number): string {
  return host.toLowerCase() + ":" + port;
}

function publicProfile(p: MockProfile): Profile {
  const { secret: _secret, passphrase: _passphrase, ...rest } = p;
  return rest;
}

function persistProfiles(): void {
  saveJson(PROFILE_KEY, profiles);
  saveJson(KNOWN_HOST_KEY, knownHosts);
}

function emitData(session: MockSession, data: string | Uint8Array): void {
  if (session.closed) return;
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  const payload: TerminalDataEvent = { sessionId: session.id, data: btoa(binary) };
  dataHandlers.forEach((handler) => handler(payload));
}

function emitExit(session: MockSession, reason: string, exitCode: number | null): void {
  if (session.closed) return;
  session.closed = true;
  const payload: TerminalExitEvent = { sessionId: session.id, reason, exitCode };
  exitHandlers.forEach((handler) => handler(payload));
}

function schedule(session: MockSession, fn: () => void, delay: number): void {
  const timer = window.setTimeout(() => {
    session.timers = session.timers.filter((t) => t !== timer);
    if (!session.closed) fn();
  }, delay);
  session.timers.push(timer);
}

function clearTimers(session: MockSession): void {
  session.timers.forEach((t) => window.clearTimeout(t));
  session.timers = [];
}

// ---------- Virtual SFTP filesystem ----------

function dirNode(children: Record<string, VNode> = {}): VNode {
  return { type: "dir", mtime: Math.floor(Date.now() / 1000) - 86400, children };
}

function fileNode(size: number, text?: string): VNode {
  return { type: "file", size, mtime: Math.floor(Date.now() / 1000) - 3600, text };
}

function buildFsRoots(session: MockSession): void {
  const user = session.username;
  const home = dirNode({
    "README.md": fileNode(1842, "# Welcome to " + session.host + "\n\nThis is a RustShell browser preview filesystem.\n"),
    "deploy.sh": fileNode(926, "#!/usr/bin/env bash\nset -euo pipefail\ndocker compose pull\ndocker compose up -d\n"),
    "notes.txt": fileNode(412, "release notes\n- 2026.12.15  deployed api v2.4.1\n- rotated logs\n"),
  });
  if (session.isSsh) {
    (home as Extract<VNode, { type: "dir" }>).children[".ssh"] = dirNode({
      authorized_keys: fileNode(742, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA... deploy@rustshell\n"),
      config: fileNode(320, "Host prod-*\n  User deploy\n  IdentityFile ~/.ssh/id_ed25519\n"),
    });
    const root = dirNode({
      home: dirNode({ [user]: home }),
      var: dirNode({
        www: dirNode({
          html: dirNode({
            "index.html": fileNode(2480, "<!doctype html>\n<title>RustShell Demo</title>\n<h1>It works!</h1>\n"),
            "app.js": fileNode(14820, "console.log('demo app');\n"),
            assets: dirNode({ "logo.svg": fileNode(1204, "<svg/>"), "style.css": fileNode(2640, "body { font-family: sans-serif; }") }),
          }),
          "nginx.conf": fileNode(1320, "server {\n  listen 80;\n  root /var/www/html;\n}\n"),
        }),
        log: dirNode({ "nginx-access.log": fileNode(1048576), "syslog": fileNode(524288) }),
      }),
      opt: dirNode({ app: dirNode({ "app.jar": fileNode(48234496), "application.yml": fileNode(946, "server:\n  port: 8080\n"), config: dirNode({ "logback.xml": fileNode(1620) }) }) }),
      tmp: dirNode({}),
      etc: dirNode({ os: dirNode({}), hostname: fileNode(16, session.host + "\n") }),
    });
    if (user === "root") {
      const r = root as Extract<VNode, { type: "dir" }>;
      r.children["root"] = home;
    }
    fsRoots.set(session.id, root);
  } else {
    const root = dirNode({
      Users: dirNode({ demo: home }),
    });
    fsRoots.set(session.id, root);
  }
}

function normalizePath(pwd: string, input: string): string {
  const raw = input.startsWith("/") ? input : pwd.replace(/\/+$/, "") + "/" + input;
  const parts: string[] = [];
  for (const seg of raw.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return "/" + parts.join("/");
}

function getNode(sessionId: string, path: string): VNode | undefined {
  const root = fsRoots.get(sessionId);
  if (!root) return undefined;
  if (path === "/") return root;
  const parts = path.split("/").filter(Boolean);
  let node: VNode = root;
  for (const part of parts) {
    if (node.type !== "dir") return undefined;
    const next: VNode | undefined = node.children[part];
    if (!next) return undefined;
    node = next;
  }
  return node;
}

function getParent(sessionId: string, path: string): Extract<VNode, { type: "dir" }> | undefined {
  const parent = getNode(sessionId, parentRemote(path));
  return parent && parent.type === "dir" ? parent : undefined;
}

function entryFromNode(path: string, node: VNode): SftpEntry {
  const name = path.split("/").filter(Boolean).pop() ?? "/";
  return {
    name,
    path,
    isDir: node.type === "dir",
    isSymlink: false,
    size: node.type === "file" ? node.size : 4096,
    modified: node.mtime,
    permissions: node.type === "dir" ? "drwxr-xr-x" : "-rw-r--r--",
  };
}

function listNodes(sessionId: string, dirPath: string): SftpEntry[] {
  const node = getNode(sessionId, dirPath);
  if (!node || node.type !== "dir") throw new BackendError("SFTP_ERROR", "SFTP 操作失败：目录不存在 " + dirPath);
  const entries = Object.entries(node.children).map(([name, child]) => entryFromNode(joinRemote(dirPath, name), child));
  entries.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  return entries;
}

// ---------- Fake shells ----------

function homeFor(username: string): string {
  return username === "root" ? "/root" : "/home/" + username;
}

function promptFor(session: MockSession): string {
  if (session.isSsh) {
    const pwd = session.pwd === session.home ? "~" : session.pwd;
    return "\x1b[1;32m" + session.username + "@" + session.host.split(".")[0] + "\x1b[0m:\x1b[1;34m" + pwd + "\x1b[0m$ ";
  }
  if (session.prompt.includes("PS")) return "PS " + session.pwd + "> ";
  return session.pwd + ">";
}

function shellBanner(session: MockSession): string {
  if (!session.isSsh) return "";
  return (
    "\x1b[0;90mWelcome to " + session.host + " (Ubuntu 24.04.3 LTS x86_64)\x1b[0m\r\n" +
    "\x1b[0;90m * Documentation:  https://help.ubuntu.com\x1b[0m\r\n" +
    "\x1b[0;90m Last login: " + new Date().toLocaleString() + " from 192.168.1.10\x1b[0m\r\n\r\n"
  );
}

function lsOutput(session: MockSession): string {
  if (session.isSsh) {
    const node = getNode(session.id, session.pwd);
    if (!node || node.type !== "dir") return "ls: cannot access '" + session.pwd + "': No such file or directory\r\n";
    const names = Object.keys(node.children).sort();
    return "\x1b[1;34m" + names.filter((n) => (node.children[n] as VNode).type === "dir").join("  ") + "\x1b[0m  " + names.filter((n) => (node.children[n] as VNode).type === "file").join("  ") + "\r\n";
  }
  return "    目录: C:\\Users\\demo\\Projects\r\n\r\nMode                 LastWriteTime         Length Name\r\n----                 -------------         ------ ----\r\nd----          2026/12/14     10:21                rustshell\r\n-a---          2026/12/15      9:05           1842 README.md\r\n-a---          2026/12/12     16:40            926 deploy.ps1\r\n";
}

function executeCommand(session: MockSession, line: string): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  const [cmd, ...args] = trimmed.split(/\s+/);
  const lower = cmd.toLowerCase();
  const rest = args.join(" ");

  if (lower === "clear" || lower === "cls") {
    emitData(session, "\x1b[2J\x1b[3J\x1b[H");
    return;
  }
  if (lower === "exit" || lower === "logout") {
    emitData(session, "\x1b[0;90mlogout\x1b[0m\r\n");
    const reason = session.isSsh ? "远程会话已结束（退出码 0）" : "本地 Shell 已退出（退出码 0）";
    schedule(session, () => emitExit(session, reason, 0), 120);
    return;
  }
  let output = "";
  switch (lower) {
    case "help":
      output =
        "RustShell 浏览器预览终端（演示模式）\r\n" +
        "可用命令：help, echo, whoami, hostname, pwd, ls/dir, cd, date, uname, cat, ping, clear, exit\r\n" +
        "桌面版会把这些输入发送到真实的 SSH 服务器或本地 PowerShell / CMD / Bash。\r\n";
      break;
    case "echo":
      output = rest + "\r\n";
      break;
    case "whoami":
      output = session.username + "\r\n";
      break;
    case "hostname":
      output = (session.isSsh ? session.host.split(".")[0] : "DESKTOP-RUSTSHELL") + "\r\n";
      break;
    case "pwd":
      output = session.pwd + "\r\n";
      break;
    case "ls":
    case "dir":
      output = lsOutput(session);
      break;
    case "cd": {
      if (!session.isSsh) {
        if (rest.startsWith("/")) output = "cd : 找不到路径，因为该路径不存在。\r\n";
        else session.pwd = "C:\\Users\\demo" + (rest && rest !== "~" ? "\\" + rest.replace(/[\\/]/g, "\\") : "");
      } else {
        const target = rest || "~";
        const resolved = target === "~" ? session.home : normalizePath(session.pwd, target);
        const node = getNode(session.id, resolved);
        if (node && node.type === "dir") session.pwd = resolved;
        else output = "bash: cd: " + target + ": No such file or directory\r\n";
      }
      break;
    }
    case "date":
      output = new Date().toString() + "\r\n";
      break;
    case "uname":
      output = (session.isSsh ? "Linux " + session.host.split(".")[0] : "MINGW64_NT-10.0-26100 DESKTOP-RUSTSHELL") + " 6.8.0-45-generic #45-Ubuntu SMP x86_64 GNU/Linux\r\n";
      break;
    case "cat": {
      if (!session.isSsh) {
        output = "cat : 无法将“cat”项识别为 cmdlet、函数、脚本文件或可运行程序的名称。\r\n";
        break;
      }
      const target = rest ? normalizePath(session.pwd, rest) : "";
      const node = target ? getNode(session.id, target) : undefined;
      if (node && node.type === "file") output = (node.text ?? "[二进制文件，演示模式不显示内容]") + (node.text?.endsWith("\n") ? "" : "\r\n");
      else output = "cat: " + (rest || "") + ": No such file or directory\r\n";
      break;
    }
    case "ping": {
      const host = args[0] || "example.com";
      output = "PING " + host + " (93.184.216.34) 56(84) bytes of data.\r\n64 bytes from " + host + ": icmp_seq=1 ttl=56 time=12.4 ms\r\n64 bytes from " + host + ": icmp_seq=2 ttl=56 time=11.9 ms\r\n64 bytes from " + host + ": icmp_seq=3 ttl=56 time=12.1 ms\r\n\r\n--- " + host + " ping statistics ---\r\n3 packets transmitted, 3 received, 0% packet loss\r\n";
      break;
    }
    case "sudo":
    case "su":
      output = "演示模式不执行交互式提权命令；请输入 help 查看可用命令。\r\n";
      break;
    default:
      output = session.isSsh
        ? "bash: " + cmd + ": command not found\r\n"
        : "'" + cmd + "' 不是内部或外部命令，也不是可运行的程序或批处理文件。\r\n";
  }
  if (output) emitData(session, output.replace(/\n/g, "\r\n").replace(/\r\r\n/g, "\r\n"));
}

function handleInput(session: MockSession, raw: string): void {
  // Strip terminal query replies (e.g. cursor position reports from xterm.js).
  let data = raw;
  while (data.length > 0) {
    if (data.startsWith("\x1b[")) {
      const match = data.match(/^\x1b\[[0-9;?]*[ -/]*[@-~]/);
      if (match) {
        data = data.slice(match[0].length);
        continue;
      }
      break;
    }
    if (data.startsWith("\x1b]")) {
      const end = data.indexOf("\x07");
      const st = data.indexOf("\x1b\\");
      if (end >= 0 && (st < 0 || end < st)) {
        data = data.slice(end + 1);
        continue;
      }
      if (st >= 0) {
        data = data.slice(st + 2);
        continue;
      }
      break;
    }
    if (data.startsWith("\x1b")) {
      data = data.slice(2);
      continue;
    }
    const ch = data[0];
    data = data.slice(1);
    if (ch === "\r" || ch === "\n") {
      emitData(session, "\r\n");
      const line = session.buffer;
      session.buffer = "";
      executeCommand(session, line);
      schedule(session, () => emitData(session, promptFor(session)), 35);
      if (ch === "\r" && data.startsWith("\n")) data = data.slice(1);
    } else if (ch === "\x7f" || ch === "\b") {
      if (session.buffer.length > 0) {
        session.buffer = session.buffer.slice(0, -1);
        emitData(session, "\b \b");
      }
    } else if (ch === "\x03") {
      session.buffer = "";
      emitData(session, "^C\r\n");
      schedule(session, () => emitData(session, promptFor(session)), 35);
    } else if (ch === "\x0c") {
      emitData(session, "\x1b[2J\x1b[3J\x1b[H");
      schedule(session, () => emitData(session, promptFor(session)), 20);
    } else if (ch === "\t") {
      // no completion in preview
    } else if (ch >= " ") {
      // Swallow escape-sequence remnants that arrive in separate chunks.
      if (ch === "^" || ch === "[") {
        // allow normal caret/bracket chars
      }
      session.buffer += ch;
      emitData(session, ch);
    }
  }
}

function createSessionFromRequest(req: ConnectRequest, id: string): MockSession {
  if (req.kind === "local") {
    const shellId = req.localShell || LOCAL_SHELLS[0].id;
    const isPs = shellId.includes("powershell") || shellId.includes("pwsh");
    const session: MockSession = {
      id,
      kind: "local",
      host: "LOCAL",
      username: "demo",
      prompt: isPs ? "PS C:\\Users\\demo> " : "C:\\Users\\demo>",
      pwd: "C:\\Users\\demo",
      home: "C:\\Users\\demo",
      isSsh: false,
      buffer: "",
      closed: false,
      started: false,
      timers: [],
    };
    sessions.set(id, session);
    buildFsRoots(session);
    return session;
  }
  const host = (req.host ?? "").trim().toLowerCase();
  const username = (req.username ?? "demo").trim();
  const home = homeFor(username);
  const session: MockSession = {
    id,
    kind: "ssh",
    host,
    username,
    prompt: "",
    pwd: home,
    home,
    isSsh: true,
    buffer: "",
    closed: false,
    started: false,
    timers: [],
  };
  sessions.set(id, session);
  buildFsRoots(session);
  return session;
}

function ensureSession(sessionId: string): MockSession {
  const session = sessions.get(sessionId);
  if (!session) throw new BackendError("SESSION_NOT_FOUND", "会话不存在或已关闭");
  return session;
}

function sftpSession(sessionId: string): MockSession {
  const session = ensureSession(sessionId);
  if (!session.isSsh) throw new BackendError("NOT_SSH", "只有 SSH 会话支持 SFTP 文件管理");
  return session;
}

let mockMonitorTick = 0;
let mockMonitorRx = 128_000_000;
let mockMonitorTx = 37_000_000;

export const mockBackend: Backend = {
  isDesktop: false,
  modeLabel: "浏览器预览 · 演示数据",

  async getAppInfo() {
    return APP_INFO;
  },
  async listProfiles() {
    return [...profiles].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name)).map(publicProfile);
  },
  async saveProfile(input: ProfileInput) {
    await sleep(80);
    const existing = input.id ? profiles.find((p) => p.id === input.id) : undefined;
    if (input.id && !existing) throw new BackendError("NOT_FOUND", "要编辑的会话不存在，可能已被删除");
    if (!input.name.trim()) throw new BackendError("VALIDATION", "请输入会话名称");
    const isLocal = input.kind === "local";
    if (!isLocal && !input.host.trim()) throw new BackendError("VALIDATION", "请输入主机地址");
    if (!isLocal && !input.username.trim()) throw new BackendError("VALIDATION", "请输入用户名");
    if (!isLocal && input.authMethod === "key" && !input.privateKeyPath?.trim()) throw new BackendError("VALIDATION", "使用密钥认证时请选择私钥文件");
    const now = new Date().toISOString();
    const remember = !isLocal && input.rememberPassword;
    const password = input.password && input.password.length > 0 ? input.password : undefined;
    const passphrase = input.passphrase && input.passphrase.length > 0 ? input.passphrase : undefined;
    const base: MockProfile = {
      id: input.id || uid("profile"),
      name: input.name.trim(),
      kind: input.kind,
      group: input.group.trim() || "默认分组",
      host: isLocal ? "" : input.host.trim(),
      port: isLocal ? 22 : input.port || 22,
      username: isLocal ? "" : input.username.trim(),
      authMethod: isLocal ? "" : input.authMethod,
      privateKeyPath: !isLocal && input.authMethod === "key" ? input.privateKeyPath?.trim() || null : null,
      localShell: isLocal ? input.localShell || LOCAL_SHELLS[0].id : null,
      rememberPassword: remember,
      initialCommand: input.initialCommand?.trim() || null,
      hasPassword: remember && (password !== undefined || Boolean(existing?.secret)),
      hasPassphrase: remember && (passphrase !== undefined || Boolean(existing?.passphrase)),
      secret: remember ? (password ?? existing?.secret) : undefined,
      passphrase: remember ? (passphrase ?? existing?.passphrase) : undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    profiles = existing ? profiles.map((p) => (p.id === base.id ? base : p)) : [...profiles, base];
    persistProfiles();
    return publicProfile(base);
  },
  async deleteProfile(id: string) {
    await sleep(60);
    if (!profiles.some((p) => p.id === id)) throw new BackendError("NOT_FOUND", "会话不存在，可能已被删除");
    profiles = profiles.filter((p) => p.id !== id);
    persistProfiles();
  },

  async getSessionDefaults() {
    return publicDefaultsState(mockDefaultsState);
  },
  async saveSessionDefaultsProfile(input: SessionDefaultsProfileInput) {
    await sleep(80);
    const name = input.name.trim();
    if (!name) throw new BackendError("VALIDATION", "请输入配置名称");
    const port = Number(input.port) || 22;
    if (port < 1 || port > 65535) throw new BackendError("VALIDATION", "默认端口必须在 1-65535 之间");
    const existing = input.id ? mockDefaultsState.profiles.find((p) => p.id === input.id) : undefined;
    if (input.id && !existing) throw new BackendError("NOT_FOUND", "要编辑的默认配置不存在，可能已被删除");
    if (!Array.isArray(input.attempts) || input.attempts.length === 0) throw new BackendError("VALIDATION", "请至少添加一种认证方式");
    const usedIds: string[] = [];
    const attempts: MockDefaultsAttempt[] = input.attempts.map((raw, index) => {
      const label = "认证方式 " + (index + 1);
      const username = raw.username.trim();
      if (!username) throw new BackendError("VALIDATION", label + "：请输入用户名");
      const authMethod: "password" | "key" = raw.authMethod === "key" ? "key" : "password";
      const keyPath = authMethod === "key" ? raw.privateKeyPath?.trim() || null : null;
      if (authMethod === "key" && !keyPath) throw new BackendError("VALIDATION", label + "：使用公钥认证时请选择默认私钥文件");
      const requestedId = raw.id?.trim();
      const existingAttempt = requestedId ? existing?.attempts.find((a) => a.id === requestedId) : undefined;
      const id = requestedId && !usedIds.includes(requestedId) ? requestedId : uid("att");
      usedIds.push(id);
      const password = raw.password && raw.password.length > 0 ? raw.password : undefined;
      const passphrase = raw.passphrase && raw.passphrase.length > 0 ? raw.passphrase : undefined;
      let secret: string | undefined;
      let pass: string | undefined;
      if (authMethod === "password" && raw.rememberPassword) {
        secret = password ?? (existingAttempt?.authMethod === "password" ? existingAttempt.secret : undefined);
      }
      if (authMethod === "key" && raw.rememberPassphrase) {
        pass = passphrase ?? (existingAttempt?.authMethod === "key" ? existingAttempt.passphrase : undefined);
      }
      return {
        id,
        username,
        authMethod,
        privateKeyPath: keyPath,
        hasPassword: Boolean(secret),
        hasPassphrase: Boolean(pass),
        secret,
        passphrase: pass,
      };
    });
    const id = existing?.id ?? uid("cfg");
    const profile: MockDefaultsProfile = { id, name, port, attempts };
    if (existing) {
      mockDefaultsState = { ...mockDefaultsState, profiles: mockDefaultsState.profiles.map((p) => (p.id === id ? profile : p)) };
    } else {
      mockDefaultsState = {
        ...mockDefaultsState,
        activeId: mockDefaultsState.activeId ?? id,
        profiles: [...mockDefaultsState.profiles, profile],
      };
    }
    persistDefaultsState();
    return publicDefaultsState(mockDefaultsState);
  },
  async deleteSessionDefaultsProfile(id: string) {
    await sleep(70);
    if (!mockDefaultsState.profiles.some((p) => p.id === id)) throw new BackendError("NOT_FOUND", "默认配置不存在，可能已被删除");
    const profilesLeft = mockDefaultsState.profiles.filter((p) => p.id !== id);
    const activeId = mockDefaultsState.activeId === id ? profilesLeft[0]?.id ?? null : mockDefaultsState.activeId ?? null;
    mockDefaultsState = { ...mockDefaultsState, activeId, profiles: profilesLeft };
    persistDefaultsState();
    return publicDefaultsState(mockDefaultsState);
  },
  async setSessionDefaultsEnabled(enabled: boolean) {
    await sleep(40);
    mockDefaultsState = { ...mockDefaultsState, enabled };
    persistDefaultsState();
    return publicDefaultsState(mockDefaultsState);
  },
  async setActiveSessionDefaults(id: string) {
    await sleep(40);
    if (!mockDefaultsState.profiles.some((p) => p.id === id)) throw new BackendError("NOT_FOUND", "默认配置不存在，可能已被删除");
    mockDefaultsState = { ...mockDefaultsState, activeId: id };
    persistDefaultsState();
    return publicDefaultsState(mockDefaultsState);
  },

  async probeHost(host: string, port: number, _proxyJump?: ProxyHop[]) {
    await sleep(320);
    const h = host.trim().replace(/^\[|\]$/g, "").toLowerCase();
    if (!h) throw new BackendError("VALIDATION", "请输入主机地址");
    if (port === 0 || port > 65535) throw new BackendError("VALIDATION", "端口必须在 1-65535 之间");
    if (h.includes("offline") || port === 65535) throw new BackendError("CONNECT_FAILED", "无法连接到 " + h + ":" + port + "：连接被拒绝（演示模式：offline / 65535 端口用于模拟离线）");
    const fp = fakeFingerprint(h);
    const known = knownHosts[hostKey(h, port)];
    const status = !known ? "new" : known.fingerprint === fp ? "known" : "changed";
    return {
      host: h,
      port,
      keyType: "ssh-ed25519",
      fingerprint: fp,
      status,
      knownFingerprint: known?.fingerprint ?? null,
      knownKeyType: known?.keyType ?? null,
    } satisfies HostKeyInfo;
  },

  async connectSession(req: ConnectRequest) {
    await sleep(420);
    if (req.kind === "local") {
      const session = createSessionFromRequest(req, uid("local"));
      return { sessionId: session.id, title: req.name || LOCAL_SHELLS.find((s) => s.id === (req.localShell || LOCAL_SHELLS[0].id))?.label || "本地终端", hostKeyFingerprint: null };
    }
    const host = (req.host ?? "").trim().replace(/^\[|\]$/g, "").toLowerCase();
    const port = req.port || 22;
    const username = (req.username ?? "").trim();
    if (!host) throw new BackendError("VALIDATION", "请输入主机地址");
    if (!username) throw new BackendError("VALIDATION", "请输入用户名");
    if (host.includes("offline")) throw new BackendError("CONNECT_FAILED", "无法连接到 " + host + ":" + port + "：连接被拒绝");
    const fp = fakeFingerprint(host);
    const known = knownHosts[hostKey(host, port)];
    const trusted = req.trustFingerprint && req.trustFingerprint === fp;
    const matchesKnown = known && known.fingerprint === fp;
    if (!trusted && !matchesKnown) {
      throw new BackendError("HOST_KEY_UNTRUSTED", "服务器 " + host + ":" + port + " 的主机密钥未受信任（ssh-ed25519，" + fp + "）。请确认指纹后再连接。");
    }
    const profile = req.profileId ? profiles.find((p) => p.id === req.profileId) : undefined;
    const authMethod = req.authMethod || "password";
    const keyPath = authMethod === "key" ? req.privateKeyPath || profile?.privateKeyPath || "" : "";
    // Mirrors the Rust backend rule: saved credentials come from the referenced
    // authentication attempt of the named default configuration (only while enabled).
    // Password attempts require the same username; key attempts require the same key
    // file (a username override via user@host may still reuse the key's passphrase).
    const defaultConfig = req.defaultConfigId ? mockDefaultsState.profiles.find((p) => p.id === req.defaultConfigId) : undefined;
    const defaultAttempt = mockDefaultsState.enabled && defaultConfig && req.defaultAttemptId ? defaultConfig.attempts.find((a) => a.id === req.defaultAttemptId) : undefined;
    let defaultPassword: string | undefined;
    let defaultPassphrase: string | undefined;
    if (defaultAttempt && defaultAttempt.authMethod === authMethod) {
      if (authMethod === "password" && defaultAttempt.username.trim() === username) {
        defaultPassword = defaultAttempt.hasPassword ? defaultAttempt.secret : undefined;
      }
      if (authMethod === "key" && keyPath.trim() === (defaultAttempt.privateKeyPath ?? "").trim()) {
        defaultPassphrase = defaultAttempt.hasPassphrase ? defaultAttempt.passphrase : undefined;
      }
    }
    if (authMethod === "password") {
      const pw = req.password || (profile?.rememberPassword ? profile.secret : undefined) || defaultPassword;
      if (pw === undefined) throw new BackendError("AUTH_REQUIRED", "该会话未保存密码，请输入登录密码");
      if (pw === "wrong") throw new BackendError("AUTH_FAILED", "认证失败：用户名或密码错误（演示模式：密码 wrong 会失败）");
    } else if (authMethod === "key") {
      if (!keyPath) throw new BackendError("VALIDATION", "使用密钥认证时请选择私钥文件");
      if (keyPath.toLowerCase().includes("missing")) throw new BackendError("KEY_ERROR", "找不到私钥文件：" + keyPath);
      const pass = req.passphrase || (profile?.rememberPassword ? profile.passphrase : undefined) || defaultPassphrase;
      if (keyPath.toLowerCase().includes("locked") && !pass) throw new BackendError("KEY_PASSPHRASE_REQUIRED", "私钥已加密，请输入私钥口令");
      if (pass === "wrong") throw new BackendError("KEY_PASSPHRASE_INVALID", "私钥口令错误，或私钥格式无效");
    }
    knownHosts[hostKey(host, port)] = { keyType: "ssh-ed25519", fingerprint: fp };
    persistProfiles();
    const session = createSessionFromRequest(req, uid("ssh"));
    return { sessionId: session.id, title: req.name || username + "@" + host, hostKeyFingerprint: fp };
  },

  async startSession(sessionId: string) {
    const session = ensureSession(sessionId);
    if (session.started) return;
    session.started = true;
    const banner = shellBanner(session);
    if (banner) emitData(session, banner);
    emitData(session, promptFor(session));
  },

  async sendInput(sessionId: string, data: string) {
    const session = sessions.get(sessionId);
    if (!session || session.closed) return;
    if (!session.started) return;
    handleInput(session, data);
  },

  async resizeSession(_sessionId: string, _cols: number, _rows: number) {
    // Nothing to resize in the simulated shell.
  },

  async closeSession(sessionId: string) {
    const session = sessions.get(sessionId);
    if (session) {
      session.closed = true;
      clearTimers(session);
    }
    sessions.delete(sessionId);
    fsRoots.delete(sessionId);
  },

  async onTerminalData(handler) {
    dataHandlers.add(handler);
    return () => dataHandlers.delete(handler);
  },

  async onTerminalExit(handler) {
    exitHandlers.add(handler);
    return () => exitHandlers.delete(handler);
  },

  async sftpList(sessionId: string, path: string) {
    await sleep(90);
    const session = sftpSession(sessionId);
    if (!fsRoots.has(sessionId)) buildFsRoots(session);
    const resolved = !path || path === "." ? session.home : normalizePath(session.pwd, path);
    const node = getNode(sessionId, resolved);
    if (!node || node.type !== "dir") throw new BackendError("SFTP_ERROR", "SFTP 操作失败：No such file or directory (" + resolved + ")");
    return { path: resolved, entries: listNodes(sessionId, resolved) } satisfies SftpListing;
  },

  async sftpMkdir(sessionId: string, path: string) {
    await sleep(80);
    sftpSession(sessionId);
    const resolved = normalizePath("/", path);
    if (getNode(sessionId, resolved)) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：文件已存在 " + resolved);
    const parent = getParent(sessionId, resolved);
    if (!parent) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：父目录不存在");
    parent.children[fileName(resolved)] = dirNode({});
    parent.mtime = Math.floor(Date.now() / 1000);
  },

  async sftpCreateFile(sessionId: string, path: string) {
    await sleep(80);
    sftpSession(sessionId);
    const resolved = normalizePath("/", path);
    if (getNode(sessionId, resolved)) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：同名文件或文件夹已存在");
    const parent = getParent(sessionId, resolved);
    if (!parent) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：父目录不存在");
    parent.children[fileName(resolved)] = fileNode(0, "");
    parent.mtime = Math.floor(Date.now() / 1000);
  },

  async sftpRename(sessionId: string, oldPath: string, newPath: string) {
    await sleep(80);
    sftpSession(sessionId);
    const node = getNode(sessionId, oldPath);
    if (!node) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：源文件不存在");
    const parent = getParent(sessionId, oldPath);
    if (!parent) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：无法重命名该路径");
    if (getNode(sessionId, newPath)) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：目标已存在");
    const targetName = fileName(newPath);
    if (!targetName) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：无效的新名称");
    delete parent.children[fileName(oldPath)];
    parent.children[targetName] = node;
  },

  async sftpDelete(sessionId: string, path: string) {
    await sleep(100);
    sftpSession(sessionId);
    const node = getNode(sessionId, path);
    if (!node) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：文件不存在");
    if (path === "/") throw new BackendError("SFTP_ERROR", "SFTP 操作失败：不能删除根目录");
    const parent = getParent(sessionId, path);
    if (parent) delete parent.children[fileName(path)];
  },

  async sftpUpload(sessionId: string, localPaths: string[], remoteDir: string) {
    await sleep(420);
    sftpSession(sessionId);
    const parent = getNode(sessionId, remoteDir);
    if (!parent || parent.type !== "dir") throw new BackendError("SFTP_ERROR", "SFTP 操作失败：远程目录不存在");
    const results: SftpTransferResult[] = [];
    for (const localPath of localPaths) {
      const name = fileName(localPath) || "upload.bin";
      const dest = joinRemote(remoteDir, name);
      if (parent.children[name]) {
        results.push({ name, localPath, remotePath: dest, bytes: 0, ok: false, error: "SFTP 操作失败：目标文件已存在（演示模式不会覆盖已有条目）" });
        continue;
      }
      const isFolder = !name.includes(".");
      const size = 8192 + (name.length * 137) % 65536;
      if (isFolder) {
        parent.children[name] = dirNode({
          "index.html": fileNode(2480, "<!doctype html><title>" + name + "</title>"),
          "app.js": fileNode(14820, "console.log('uploaded');"),
          assets: dirNode({ "style.css": fileNode(2640) }),
        });
        results.push({ name, localPath, remotePath: dest, bytes: size * 3, ok: true, error: null });
      } else {
        parent.children[name] = fileNode(size);
        results.push({ name, localPath, remotePath: dest, bytes: size, ok: true, error: null });
      }
    }
    parent.mtime = Math.floor(Date.now() / 1000);
    return results;
  },

  async sftpReadText(sessionId: string, path: string): Promise<SftpTextFile> {
    await sleep(120);
    const session = sftpSession(sessionId);
    if (!fsRoots.has(sessionId)) buildFsRoots(session);
    const node = getNode(sessionId, path);
    if (!node) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：文件不存在");
    if (node.type !== "file") throw new BackendError("SFTP_ERROR", "SFTP 操作失败：不能以文本方式打开文件夹");
    if (node.size > 2 * 1024 * 1024) throw new BackendError("SFTP_TOO_LARGE", "文件过大（演示超限），请下载后编辑");
    return { path, content: node.text ?? "", size: node.size, modified: node.mtime, encoding: "utf-8" };
  },

  async sftpWriteText(sessionId: string, path: string, content: string, _encoding: string): Promise<SftpWriteResult> {
    await sleep(160);
    const session = sftpSession(sessionId);
    if (!fsRoots.has(sessionId)) buildFsRoots(session);
    const node = getNode(sessionId, path);
    if (!node || node.type !== "file") throw new BackendError("SFTP_ERROR", "SFTP 操作失败：文件不存在");
    node.text = content;
    node.size = content.length;
    node.mtime = Math.floor(Date.now() / 1000);
    return { path, bytes: content.length, modified: node.mtime };
  },

  async sftpDownload(sessionId: string, remotePath: string, _localPath: string) {
    await sleep(360);
    sftpSession(sessionId);
    const node = getNode(sessionId, remotePath);
    if (!node) throw new BackendError("SFTP_ERROR", "SFTP 操作失败：远程文件不存在");
    const walk = (n: VNode): number => (n.type === "file" ? n.size : 4096 + Object.values(n.children).reduce((sum, c) => sum + walk(c), 0));
    return walk(node);
  },

  async monitorSnapshot(_sessionId: string) {
    await sleep(90);
    mockMonitorTick += 1;
    const tick = mockMonitorTick;
    const wave = (base: number, amp: number, phase: number, period: number) => base + Math.sin(tick / period + phase) * amp;
    const round1 = (value: number) => Math.round(value * 10) / 10;
    const cpuUsage = Math.min(97, Math.max(3, wave(31, 13, 0.4, 4.5) + (tick % 5 === 0 ? 9 : 0)));
    const rxRate = Math.max(12_000, wave(860_000, 520_000, 0.2, 2.7) + (tick % 4) * 55_000);
    const txRate = Math.max(6_000, wave(172_000, 86_000, 1.1, 3.1));
    mockMonitorRx += rxRate * 2.5;
    mockMonitorTx += txRate * 2.5;
    const gib = 1024 ** 3;
    const totalMem = 16 * gib;
    const usedMem = (8.9 + Math.sin(tick / 3.4) * 0.42) * gib;
    const swapTotal = 4 * gib;
    const swapUsed = (0.42 + Math.sin(tick / 4.8) * 0.03) * gib;
    const processDefs: Array<[number, string, number, number, number, number, number]> = [
      [1842, "postgres", 26, 12, 1.1, 18, 4],
      [931, "nginx", 14, 4, 0.6, 3, 3.5],
      [4217, "node", 22, 9, 1.4, 14, 5.2],
      [772, "dockerd", 9, 3, 0.9, 5, 4.4],
      [2088, "redis-server", 4, 2, 1.2, 0.8, 6],
      [1, "systemd", 1, 1, 0.5, 0.4, 7],
      [3104, "rustshell-agent", 3.5, 2.5, 1.0, 2.4, 3.8],
      [655, "sshd", 0.6, 0.8, 0.4, 0.2, 5.5],
      [2980, "containerd", 2.2, 1.6, 0.8, 1.1, 4.9],
      [5120, "kubelet", 6.5, 3.8, 1.3, 4.2, 6.4],
    ];
    const processes: MonitorProcess[] = processDefs.map(([pid, name, cpuBase, cpuAmp, phase, memBase, memAmp]) => ({
      pid,
      name,
      cpuPercent: Math.max(0, round1(wave(cpuBase, cpuAmp, phase, 4.2))),
      memPercent: Math.max(0, round1(wave(memBase, memAmp, phase, 6.1))),
      rssBytes: Math.max(1024 * 1024, Math.round((memBase / 100) * totalMem * (1 + Math.sin(tick / 6.1 + phase) * 0.08))),
    }));
    return {
      timestamp: Date.now(),
      hostname: "prod-web-01",
      uptimeSeconds: 86400 * 12 + 4600 + tick * 2.5,
      loadAvg: [round1(wave(1.25, 0.38, 0, 5)), round1(wave(0.98, 0.24, 0.8, 6)), round1(wave(0.76, 0.16, 1.4, 7))],
      cpu: { usagePercent: round1(cpuUsage), cores: 8, model: "Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz" },
      memory: {
        totalBytes: totalMem,
        usedBytes: Math.round(usedMem),
        availableBytes: Math.round(totalMem - usedMem),
        swapTotalBytes: swapTotal,
        swapUsedBytes: Math.round(swapUsed),
        usedPercent: round1((usedMem / totalMem) * 100),
      },
      disks: [
        { mount: "/", filesystem: "/dev/vda1", totalBytes: 240 * gib, usedBytes: (138 + Math.sin(tick / 12) * 0.6) * gib, availableBytes: 102 * gib, usedPercent: round1((138.2 / 240) * 100) },
        { mount: "/boot", filesystem: "/dev/vda2", totalBytes: 1 * gib, usedBytes: 204 * 1024 * 1024, availableBytes: 820 * 1024 * 1024, usedPercent: 20 },
        { mount: "/data", filesystem: "/dev/vdb1", totalBytes: 1024 * gib, usedBytes: 412 * gib, availableBytes: 612 * gib, usedPercent: round1((412 / 1024) * 100) },
        { mount: "/disk/vol1", filesystem: "/dev/vdc1", totalBytes: 2048 * gib, usedBytes: 1434 * gib, availableBytes: 614 * gib, usedPercent: 70 },
        { mount: "/disk/vol2", filesystem: "/dev/vdd1", totalBytes: 2048 * gib, usedBytes: 1741 * gib, availableBytes: 307 * gib, usedPercent: 85 },
        { mount: "/disk/vol3", filesystem: "/dev/vde1", totalBytes: 1024 * gib, usedBytes: 461 * gib, availableBytes: 563 * gib, usedPercent: 45 },
        { mount: "/var/log", filesystem: "/dev/vdf1", totalBytes: 50 * gib, usedBytes: 12 * gib, availableBytes: 38 * gib, usedPercent: 24 },
      ],
      network: { rxBytes: Math.round(mockMonitorRx), txBytes: Math.round(mockMonitorTx) },
      processes,
    } satisfies MonitorSnapshot;
  },

  async takeLocalSshRequests(): Promise<LocalSshRequest[]> {
    return [];
  },

  async getSshHomeDir(sessionId: string): Promise<string> {
    await sleep(30);
    const session = sftpSession(sessionId);
    return session.username === "root" ? "/root" : "/home/" + session.username;
  },

  async getSshConfigInfo(): Promise<SshConfigInfo> {
    await sleep(70);
    return {
      path: "C:\\Users\\demo\\.ssh\\config",
      exists: true,
      hosts: [
        { pattern: "www.example.test", summary: "用户 root", connectable: "www.example.test" },
        { pattern: "centos", summary: "→ 192.168.60.128 · 用户 root", connectable: "centos" },
        { pattern: "jump-box", summary: "→ 1122.example.com · 用户 ops · 端口 11222 · 私钥 id_ed25519", connectable: "jump-box" },
        { pattern: "ipmi-*, j:*, J:*", summary: "经 jump-box 跳转 · 用户 svc", connectable: null },
      ],
      matches: [
        { rule: "Match originalhost 11.*.*.1,10.*.*.1,11.*.*.2", summary: "经 jump-box 跳转 · 用户 ops" },
      ],
      error: null,
    };
  },

  async resolveSshTarget(host: string, username?: string, port?: number): Promise<OpenSshTarget> {
    await sleep(40);
    const original = host.trim();
    const configPath = "C:\\Users\\demo\\.ssh\\config";
    const key = "C:\\Users\\demo\\.ssh\\id_ed25519";
    const jump: ProxyHop = { host: "1122.example.com", port: 11222, username: "ops", identityFiles: [key] };
    if (original === "jump-box") {
      return { matched: true, originalHost: original, host: "1122.example.com", port: port ?? 11222, username: username || "ops", identityFiles: [key], proxyJump: [], configPath };
    }
    if (original === "centos") {
      return { matched: true, originalHost: original, host: "192.168.60.128", port: port ?? 22, username: username || "root", identityFiles: [key], proxyJump: [], configPath };
    }
    if (original === "www.example.test") {
      return { matched: true, originalHost: original, host: original, port: port ?? 22, username: username || "root", identityFiles: [key], proxyJump: [], configPath };
    }
    const proxied = /^11\.\d+\.\d+\.1$/.test(original) || /^10\.\d+\.\d+\.1$/.test(original) || /^11\.\d+\.\d+\.2$/.test(original);
    if (proxied) {
      return { matched: true, originalHost: original, host: original, port: port ?? 22, username: username || "ops", identityFiles: [key], proxyJump: [jump], configPath };
    }
    return { matched: false, originalHost: original, host: original, port: port ?? 22, username: username || null, identityFiles: [], proxyJump: [], configPath };
  },

  async pickPrivateKey() {
    return "C:\\Users\\demo\\.ssh\\id_ed25519";
  },
  async pickUploadFiles() {
    return ["C:\\Users\\demo\\Desktop\\deploy-2026-12.tar.gz", "C:\\Users\\demo\\Documents\\config.yaml"];
  },
  async pickUploadFolder() {
    return "C:\\Users\\demo\\Projects\\web-assets";
  },
  async pickSavePath(defaultName: string) {
    return "C:\\Users\\demo\\Downloads\\" + defaultName;
  },
  async pickDirectory() {
    return "C:\\Users\\demo\\Downloads";
  },
  async readClipboard() {
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text) return text;
      }
    } catch {
      // fall through to memory clipboard
    }
    return memoryClipboard;
  },
  async writeClipboard(text: string) {    memoryClipboard = text;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
    } catch {
      // ignore
    }
  },
  async openExternal(url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
  },
};
