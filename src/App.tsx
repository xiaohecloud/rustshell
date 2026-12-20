import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Info, Link2, Link2Off, Plus, Unplug, X, Zap } from "lucide-react";
import type { Backend } from "./lib/backend";
import { asBackendError } from "./lib/backend";
import {
  applyCwdFromCommand,
  applyRemoteHome,
  buildLocalCdCommand,
  buildSshCdCommand,
  createLocalCwdState,
  createSshCwdState,
  resolveCwdPath,
  type SessionCwd,
} from "./lib/sessionCwd";
import type {
  AppInfo,
  AuthMethod,
  ConnectBase,
  ConnectRequest,
  HostKeyInfo,
  OpenSshTarget,
  Profile,
  ProfileInput,
  SecretPromptOptions,
  SessionDefaultsAttempt,
  SessionDefaultsProfile,
  SessionDefaultsProfileInput,
  SessionDefaultsState,
  SessionKind,
  SessionTab,
  Settings as SettingsType,
  Snippet,
  ToastItem,
} from "./types";
import {
  EMPTY_SESSION_DEFAULTS,
  activeDefaultsProfile,
  authMethodLabel,
  base64ToBytes,
  effectiveSessionDefaults,
  estimateTerminalSize,
  parseQuickTarget,
  quickConnectPlaceholderForProfile,
  shellById,
  type QuickTarget,
} from "./lib/utils";
import { Logo } from "./components/Logo";
import { TopBar } from "./components/TopBar";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { Welcome } from "./components/Welcome";
import { TerminalPane } from "./components/TerminalPane";
import { SftpPanel } from "./components/SftpPanel";
import { SnippetsBar } from "./components/SnippetsBar";
import { StatusBar } from "./components/StatusBar";
import { ConnectionDialog, type QuickInitial } from "./components/ConnectionDialog";
import { SecretDialog } from "./components/SecretDialog";
import { ManualAuthDialog, type ManualAuthCredentials } from "./components/ManualAuthDialog";
import { HostKeyDialog } from "./components/HostKeyDialog";
import { SettingsDialog, DEFAULT_SETTINGS } from "./components/SettingsDialog";
import { SyncInputDialog } from "./components/SyncInputDialog";
import { applyThemeToDocument, isThemeId } from "./lib/themes";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { Modal } from "./components/Modal";
import { Toasts } from "./components/Toasts";

const SETTINGS_KEY = "rustshell.settings.v1";
const SNIPPETS_KEY = "rustshell.snippets.v1";
const UI_KEY = "rustshell.ui.v1";

const EMPTY_DEFAULTS_STATE: SessionDefaultsState = { enabled: true, activeId: null, profiles: [] };

const DEMO_SNIPPETS: Snippet[] = [
  { id: "demo-snippet-1", name: "查看磁盘", command: "df -h" },
  { id: "demo-snippet-2", name: "查看内存", command: "free -h" },
  { id: "demo-snippet-3", name: "系统信息", command: "uname -a" },
  { id: "demo-snippet-4", name: "列出文件", command: "ls -la" },
];

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable; runtime state still works.
  }
}

function loadSettings(): SettingsType {
  const parsed = readStored<Partial<SettingsType> | null>(SETTINGS_KEY, null);
  if (!parsed || typeof parsed !== "object") return { ...DEFAULT_SETTINGS };
  return {
    ...DEFAULT_SETTINGS,
    ...parsed,
    theme: isThemeId(parsed.theme) ? parsed.theme : DEFAULT_SETTINGS.theme,
    fontSize: Math.min(24, Math.max(11, Number(parsed.fontSize) || DEFAULT_SETTINGS.fontSize)),
    scrollback: Number(parsed.scrollback) > 0 ? Number(parsed.scrollback) : DEFAULT_SETTINGS.scrollback,
    autoTrustHostKeys: parsed.autoTrustHostKeys === true,
    useOpenSshConfig: parsed.useOpenSshConfig !== false,
  };
}

function loadSnippets(isDesktop: boolean): Snippet[] {
  const stored = readStored<Snippet[] | null>(SNIPPETS_KEY, null);
  if (Array.isArray(stored)) return stored.filter((s) => s && typeof s.name === "string" && typeof s.command === "string");
  return isDesktop ? [] : DEMO_SNIPPETS;
}

interface UiState {
  sidebarOpen: boolean;
  sftpOpen: boolean;
  snippetsOpen: boolean;
}

function loadUi(): UiState {
  const parsed = readStored<Partial<UiState> | null>(UI_KEY, null);
  return {
    sidebarOpen: parsed?.sidebarOpen !== false,
    sftpOpen: parsed?.sftpOpen === true,
    snippetsOpen: parsed?.snippetsOpen !== false,
  };
}

function sortProfiles(list: Profile[]): Profile[] {
  return [...list].sort((a, b) => a.group.localeCompare(b.group, "zh-CN") || a.name.localeCompare(b.name, "zh-CN"));
}

function uid(prefix: string): string {
  return prefix + "-" + Math.random().toString(36).slice(2, 10);
}

// Parses simple "ssh [user@]host[:port]" / "ssh -p port user@host" commands typed
// in the local fallback shell so they can be handled by RustShell's SSH engine.
function parseLocalSshCommand(line: string): QuickTarget | null {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens[0].toLowerCase() !== "ssh") return null;
  const stripQuotes = (value: string) =>
    value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
      ? value.slice(1, -1)
      : value;
  let userOpt: string | undefined;
  let portOpt: number | undefined;
  let target: string | undefined;
  for (let i = 1; i < tokens.length; i += 1) {
    const raw = tokens[i];
    if (raw === "-p" || raw === "-l") {
      const value = tokens[i + 1];
      if (!value) return null;
      i += 1;
      if (raw === "-p") {
        if (!/^\d{1,5}$/.test(value)) return null;
        const port = Number(value);
        if (port < 1 || port > 65535) return null;
        portOpt = port;
      } else {
        userOpt = stripQuotes(value);
      }
      continue;
    }
    if (/^-p\d{1,5}$/.test(raw)) {
      const port = Number(raw.slice(2));
      if (port < 1 || port > 65535) return null;
      portOpt = port;
      continue;
    }
    if (/^-l.+/.test(raw)) {
      userOpt = stripQuotes(raw.slice(2));
      continue;
    }
    const token = stripQuotes(raw);
    if (token.startsWith("-")) return null; // -i / -v / -L / -o ...: keep system ssh behavior
    if (target !== undefined) return null; // remote command or multiple targets: system ssh
    target = token;
  }
  if (!target) return null;
  let combined = target;
  if (userOpt && !combined.includes("@")) combined = userOpt + "@" + combined;
  if (portOpt !== undefined) {
    if (combined.startsWith("[")) {
      if (!combined.includes("]:")) combined += ":" + portOpt;
    } else if (!combined.includes(":")) {
      combined += ":" + portOpt;
    }
  }
  return parseQuickTarget(combined);
}

// Keeps track of the text typed at a local shell prompt for ssh-command interception.
function updateLocalLineBuffer(buffer: string, data: string): string {
  let next = buffer;
  for (const ch of data) {
    if (ch === "\x7f" || ch === "\b") next = next.slice(0, -1);
    else if (ch === "\x03" || ch === "\x15") next = "";
    else if (ch === "\t") next = "";
    else if (ch >= " ") next += ch;
  }
  return next;
}

// Strips terminal control sequences from input before tracking the local prompt
// line. xterm reports focus in/out as ESC[I / ESC[O through onData, and shell
// editing keys arrive as CSI/SS3 sequences; those must never become part of the
// tracked command text. Bracketed-paste markers are removed while keeping the
// pasted text itself.
function stripEscapeSequences(data: string): { text: string; hadOtherEscape: boolean } {
  let text = "";
  let hadOtherEscape = false;
  let index = 0;
  while (index < data.length) {
    if (data[index] !== "\x1b") {
      text += data[index];
      index += 1;
      continue;
    }
    if (data.startsWith("\x1b[I", index) || data.startsWith("\x1b[O", index)) {
      index += 3;
      continue;
    }
    if (data.startsWith("\x1b[200~", index) || data.startsWith("\x1b[201~", index)) {
      index += 6;
      continue;
    }
    hadOtherEscape = true;
    const next = data[index + 1];
    if (next === "[") {
      index += 2;
      while (index < data.length && (data.charCodeAt(index) < 0x40 || data.charCodeAt(index) > 0x7e)) {
        index += 1;
      }
      if (index < data.length) index += 1;
    } else if (next === "O") {
      index += 3;
    } else {
      index += 2;
    }
  }
  return { text, hadOtherEscape };
}

function profileToInput(profile: Profile, overrides?: Partial<ProfileInput>): ProfileInput {
  return {
    id: profile.id,
    name: profile.name,
    kind: profile.kind,
    group: profile.group,
    host: profile.host,
    port: profile.port,
    username: profile.username,
    authMethod: profile.authMethod === "key" ? "key" : "password",
    privateKeyPath: profile.privateKeyPath ?? null,
    localShell: profile.localShell ?? null,
    rememberPassword: profile.rememberPassword,
    initialCommand: profile.initialCommand ?? null,
    ...overrides,
  };
}

type DialogState =
  | { id: number; mode: "new" }
  | { id: number; mode: "edit"; profile: Profile }
  | { id: number; mode: "quick"; quickInitial: QuickInitial };

interface DefaultAttemptsPlan {
  configId: string;
  configName: string;
  attempts: SessionDefaultsAttempt[];
  /** Explicit user@host username override applied to every attempt. */
  usernameOverride?: string;
}


function localShellUsesSshShim(program?: string): boolean {
  if (!program) return false;
  const base = program.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return base === "powershell.exe" || base === "pwsh.exe" || base === "cmd.exe";
}

interface ConnectPlan {
  base: ConnectBase;
  cols: number;
  rows: number;
  secret?: string;
  passphrase?: string;
  /** When set, credentials are tried one by one in this order until one succeeds. */
  defaultAttempts?: DefaultAttemptsPlan;
  /** Attach the SSH session as an overlay in this local tab, keeping its local shell alive. */
  overlayTabKey?: string;
  /** Current directory for a duplicated session (after initial cd). */
  initialCwd?: string;
}

interface SecretEntry {
  opts: SecretPromptOptions;
  resolve: (value: { secret: string; remember: boolean } | null) => void;
}

interface HostKeyEntry {
  info: HostKeyInfo;
  target: string;
  resolve: (ok: boolean) => void;
}

interface ManualAuthEntry {
  host: string;
  port: number;
  configName: string;
  initialUsername: string;
  initialAuthMethod: AuthMethod;
  initialKeyPath?: string | null;
  base: ConnectBase;
  cols: number;
  rows: number;
  trustedFingerprint?: string;
  notice: string;
  error?: string;
  username?: string;
  busy?: boolean;
  overlayTabKey?: string;
  initialCwd?: string;
}

interface AppConfirm {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  icon?: ReactNode;
  onConfirm: () => void;
}

function SnippetDialog({ onClose, onSave }: { onClose: () => void; onSave: (name: string, command: string) => void }) {
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const n = name.trim();
    const c = command.trim();
    if (!n) {
      setError("请输入命令名称");
      return;
    }
    if (!c) {
      setError("请输入要执行的命令");
      return;
    }
    onSave(n, c);
    onClose();
  };

  return (
    <Modal
      title="添加快捷命令"
      subtitle="保存常用命令，在终端下方一键插入到当前会话；按顺序自动绑定 Ctrl+F1、Ctrl+F2… 快捷键"
      icon={<Zap size={19} />}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={submit}><Plus size={14} /> 添加快捷命令</button>
        </>
      }
    >
      <div className="conn-form">
        {error && <div className="form-error-banner" role="alert">{error}</div>}
        <div className="field">
          <label className="field-label" htmlFor="snippet-name">名称<span className="req">*</span></label>
          <input
            id="snippet-name"
            className="input"
            value={name}
            autoFocus
            placeholder="例如：查看磁盘占用"
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
            }}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="snippet-command">命令<span className="req">*</span></label>
          <input
            id="snippet-command"
            className="input mono-input"
            value={command}
            placeholder="例如：df -h"
            spellCheck={false}
            onChange={(event) => {
              setCommand(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
            }}
          />
          <div className="field-hint">点击命令或按快捷键时只把命令插入当前活动终端，不会自动回车；可继续补参数后自行按 Enter 执行（命令末尾缺少空白时会自动补一个空格）。</div>
        </div>
      </div>
    </Modal>
  );
}

export function App({ backend }: { backend: Backend }) {
  const isPreview = !backend.isDesktop;
  const initialUi = useRef<UiState>(loadUi()).current;

  const [settings, setSettings] = useState<SettingsType>(loadSettings);
  const [snippets, setSnippets] = useState<Snippet[]>(() => loadSnippets(backend.isDesktop));
  const [sidebarOpen, setSidebarOpen] = useState(initialUi.sidebarOpen);
  const [sftpOpen, setSftpOpen] = useState(initialUi.sftpOpen);
  const [snippetsOpen, setSnippetsOpen] = useState(initialUi.snippetsOpen);

  const [info, setInfo] = useState<AppInfo | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [defaultsState, setDefaultsState] = useState<SessionDefaultsState>(EMPTY_DEFAULTS_STATE);
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  const [tabs, setTabs] = useState<SessionTab[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(false);
  const [syncGroup, setSyncGroup] = useState<string[]>([]);
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [snippetDialogOpen, setSnippetDialogOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<AppConfirm | null>(null);
  const [secretPrompt, setSecretPrompt] = useState<SecretEntry | null>(null);
  const [hostKeyPrompt, setHostKeyPrompt] = useState<HostKeyEntry | null>(null);
  const [manualAuth, setManualAuth] = useState<ManualAuthEntry | null>(null);
  const [connectingLabel, setConnectingLabel] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [bannerClosed, setBannerClosed] = useState(false);
  const [, setCwdRevision] = useState(0);

  const dialogSeq = useRef(0);
  const connectingRef = useRef(false);
  const terminalHandlersRef = useRef(new Map<string, (data: Uint8Array) => void>());

  const tabsRef = useRef(tabs);
  const activeKeyRef = useRef(activeKey);
  const profilesRef = useRef(profiles);
  const defaultsRef = useRef(defaultsState);
  const syncEnabledRef = useRef(syncEnabled);
  const syncGroupRef = useRef(syncGroup);
  const syncErrorAtRef = useRef(0);
  const snippetsRef = useRef(snippets);
  const sendSnippetRef = useRef<(snippet: Snippet) => void>(() => undefined);
  const localInputBuffersRef = useRef<Map<string, string>>(new Map());
  const sessionCwdRef = useRef<Map<string, SessionCwd>>(new Map());
  const commandLineRef = useRef<Map<string, string>>(new Map());
  const handleQuickTargetRef = useRef<((target: QuickTarget, overlayTabKey?: string) => void) | null>(null);
  const pendingOverlayTabKeyRef = useRef<string | null>(null);
  const reconnectShortcutRef = useRef<() => void>(() => undefined);
  const infoRef = useRef(info);
  const settingsRef = useRef(settings);
  const uiRef = useRef<UiState>({ sidebarOpen, sftpOpen, snippetsOpen });
  tabsRef.current = tabs;
  activeKeyRef.current = activeKey;
  profilesRef.current = profiles;
  defaultsRef.current = defaultsState;
  syncEnabledRef.current = syncEnabled;
  syncGroupRef.current = syncGroup;
  snippetsRef.current = snippets;
  infoRef.current = info;
  settingsRef.current = settings;
  uiRef.current = { sidebarOpen, sftpOpen, snippetsOpen };

  const activeTab = tabs.find((t) => t.key === activeKey) ?? undefined;
  const activeSshCwd =
    activeTab && activeTab.kind === "ssh" && activeTab.status === "connected"
      ? sessionCwdRef.current.get(activeTab.sessionId)?.cwd ?? null
      : null;
  const connectedProfileIds = new Set(tabs.filter((t) => t.status === "connected" && t.profileId).map((t) => t.profileId as string));
  const modalBlocking = Boolean(dialog || settingsOpen || snippetDialogOpen || confirmState || secretPrompt || hostKeyPrompt || manualAuth);

  const modalRef = useRef(modalBlocking);
  modalRef.current = modalBlocking;
  const activeTabForCloseRef = useRef(activeTab);

  const notify = useCallback((kind: ToastItem["kind"], message: string) => {
    const id = uid("toast");
    setToasts((prev) => [...prev.slice(-4), { id, kind, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, kind === "error" ? 7000 : 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const upsertProfileLocal = useCallback((profile: Profile) => {
    const prev = profilesRef.current;
    const exists = prev.some((p) => p.id === profile.id);
    const next = sortProfiles(exists ? prev.map((p) => (p.id === profile.id ? profile : p)) : [...prev, profile]);
    profilesRef.current = next;
    setProfiles(next);
  }, []);

  const removeProfileLocal = useCallback((id: string) => {
    const next = profilesRef.current.filter((p) => p.id !== id);
    profilesRef.current = next;
    setProfiles(next);
  }, []);

  // Persist UI preferences.
  useEffect(() => {
    writeStored(SETTINGS_KEY, settings);
  }, [settings]);

  useEffect(() => {
    writeStored(SNIPPETS_KEY, snippets);
  }, [snippets]);

  // Keep the sync group in step with open sessions: drop disconnected tabs but keep
  // sync mode enabled, so the active session can be added back individually even
  // when only one member (or none) remains.
  useEffect(() => {
    const connectedKeys = new Set(tabs.filter((t) => t.status === "connected").map((t) => t.key));
    const nextGroup = syncGroupRef.current.filter((key) => connectedKeys.has(key));
    if (nextGroup.length !== syncGroupRef.current.length) {
      setSyncGroup(nextGroup);
    }
  }, [tabs]);

  useEffect(() => {
    writeStored(UI_KEY, { sidebarOpen, sftpOpen, snippetsOpen });
  }, [sidebarOpen, sftpOpen, snippetsOpen]);

  useLayoutEffect(() => {
    applyThemeToDocument(settings.theme);
  }, [settings.theme]);

  // Load initial app info and profiles.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [appInfo, profileList, savedDefaultsState] = await Promise.all([
          backend.getAppInfo(),
          backend.listProfiles(),
          backend.getSessionDefaults(),
        ]);
        if (cancelled) return;
        infoRef.current = appInfo;
        profilesRef.current = profileList;
        defaultsRef.current = savedDefaultsState;
        setInfo(appInfo);
        setProfiles(profileList);
        setDefaultsState(savedDefaultsState);
        setReady(true);
      } catch (err) {
        if (cancelled) return;
        setInitError(asBackendError(err).message);
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [backend]);

  // Register backend terminal event streams once.
  useEffect(() => {
    let cancelled = false;
    let unData: (() => void) | undefined;
    let unExit: (() => void) | undefined;
    void backend
      .onTerminalData((event) => {
        const handler = terminalHandlersRef.current.get(event.sessionId);
        if (!handler) return;
        try {
          handler(base64ToBytes(event.data));
        } catch {
          // Ignore malformed chunks rather than crashing the UI.
        }
      })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else unData = unlisten;
      });
    void backend
      .onTerminalExit((event) => {
        const exiting = tabsRef.current.find((t) => t.sessionId === event.sessionId);
        if (exiting && exiting.kind === "ssh" && exiting.status === "connected") {
          const localSessionId = exiting.localSessionId;
          if (localSessionId) {
            // SSH was an overlay on a local base: hide SSH and reveal the still-running
            // local terminal in the same tab (same prompt/scrollback), like Xshell.
            const fallback = exiting.localBaseOrigin === "fallback";
            const next: SessionTab[] = tabsRef.current.map((t) => {
              if (t.sessionId !== event.sessionId) return t;
              return {
                ...t,
                sessionId: localSessionId,
                kind: "local" as const,
                status: "connected" as const,
                title: fallback ? t.title : (t.localBaseTitle || t.title),
                subtitle: fallback ? (t.localBaseSubtitle || t.subtitle) : (t.localBaseSubtitle || t.subtitle),
                sshDisconnected: fallback,
                exitReason: undefined,
                exitCode: null,
                reconnectBase: t.reconnectBase,
                lastSshCwd: sessionCwdRef.current.get(event.sessionId)?.cwd ?? t.lastSshCwd,
              };
            });
            tabsRef.current = next;
            setTabs(next);
            return;
          }
          // Pure SSH tab: open a local fallback prompt in the same tab, keeping the
          // SSH session title and showing a red disconnected indicator.
          const shell = shellById(infoRef.current, null);
          const label = shell?.label || "本地终端";
          const cols = exiting.cols || 100;
          const rows = exiting.rows || 30;
          const tabKey = exiting.key;
          const originalTitle = exiting.title;
          const originalSubtitle = exiting.subtitle;
          void (async () => {
            try {
              const resp = await backend.connectSession({ kind: "local", name: label, cols, rows, localShell: shell?.id });
              seedSessionCwd(resp.sessionId, "local", undefined, shell?.program);
              const idx = tabsRef.current.findIndex((t) => t.key === tabKey);
              if (idx < 0) {
                void backend.closeSession(resp.sessionId).catch(() => undefined);
                return;
              }
              const old = tabsRef.current[idx];
              if (old.sessionId !== event.sessionId) {
                void backend.closeSession(resp.sessionId).catch(() => undefined);
                return;
              }
              const next = [...tabsRef.current];
              next[idx] = {
                ...old,
                sessionId: resp.sessionId,
                kind: "local",
                status: "connected",
                localSessionId: resp.sessionId,
                localBaseTitle: label,
                localBaseSubtitle: label + (shell?.program ? " · " + shell.program : ""),
                localBaseOrigin: "fallback",
                localShell: shell?.id ?? old.localShell,
                title: originalTitle,
                subtitle: originalSubtitle,
                exitReason: undefined,
                exitCode: null,
                sshDisconnected: true,
                reconnectBase: old.reconnectBase,
                lastSshCwd: sessionCwdRef.current.get(event.sessionId)?.cwd ?? old.lastSshCwd,
                cols,
                rows,
              };
              tabsRef.current = next;
              setTabs(next);
            } catch (err) {
              setTabs((prev) => {
                const next = prev.map((t) =>
                  t.key === tabKey
                    ? { ...t, status: "closed" as const, exitReason: event.reason, exitCode: event.exitCode ?? null }
                    : t,
                );
                tabsRef.current = next;
                return next;
              });
              notify("error", "SSH 会话已结束，打开本地终端失败：" + asBackendError(err).message);
            }
          })();
          return;
        }
        setTabs((prev) => {
          const next = prev.map((t) =>
            t.sessionId === event.sessionId
              ? { ...t, status: "closed" as const, exitReason: event.reason, exitCode: event.exitCode ?? null }
              : t,
          );
          tabsRef.current = next;
          return next;
        });
      })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else unExit = unlisten;
      });
    return () => {
      cancelled = true;
      unData?.();
      unExit?.();
    };
  }, [backend]);

  const registerTerminalHandler = useCallback((sessionId: string, handler: (data: Uint8Array) => void) => {
    terminalHandlersRef.current.set(sessionId, handler);
    return () => {
      if (terminalHandlersRef.current.get(sessionId) === handler) {
        terminalHandlersRef.current.delete(sessionId);
      }
    };
  }, []);

  const updateTabSize = useCallback((key: string, cols: number, rows: number) => {
    setTabs((prev) => {
      const target = prev.find((t) => t.key === key);
      if (!target || (target.cols === cols && target.rows === rows)) return prev;
      const next = prev.map((t) => (t.key === key ? { ...t, cols, rows } : t));
      tabsRef.current = next;
      return next;
    });
  }, []);

  const makeSize = (kind: SessionKind) => estimateTerminalSize(uiRef.current.sidebarOpen, uiRef.current.sftpOpen && kind === "ssh", uiRef.current.snippetsOpen);

  const planFromProfile = (profile: Profile): ConnectPlan => {
    const size = makeSize(profile.kind);
    const base: ConnectBase = {
      kind: profile.kind,
      name: profile.name,
      host: profile.kind === "ssh" ? profile.host : undefined,
      port: profile.kind === "ssh" ? profile.port : undefined,
      username: profile.kind === "ssh" ? profile.username : undefined,
      authMethod: profile.kind === "ssh" ? (profile.authMethod === "key" ? "key" : "password") : undefined,
      privateKeyPath: profile.privateKeyPath ?? undefined,
      localShell: profile.localShell ?? undefined,
      initialCommand: profile.initialCommand ?? undefined,
      profileId: profile.id,
    };
    return { base, ...size };
  };

  const planFromDefaultConfig = (
    profile: SessionDefaultsProfile,
    host: string,
    port: number,
    options?: { name?: string; initialCommand?: string; usernameOverride?: string },
  ): ConnectPlan => {
    const first = profile.attempts[0];
    const usernameOverride = options?.usernameOverride?.trim() || undefined;
    const base: ConnectBase = {
      kind: "ssh",
      name: options?.name,
      host,
      port,
      username: usernameOverride || first?.username || "",
      authMethod: first?.authMethod === "key" ? "key" : "password",
      privateKeyPath: first?.authMethod === "key" ? first.privateKeyPath ?? undefined : undefined,
      initialCommand: options?.initialCommand,
      defaultConfigId: profile.id,
      loginUsernameOverride: usernameOverride,
    };
    return {
      base,
      ...makeSize("ssh"),
      defaultAttempts: {
        configId: profile.id,
        configName: profile.name,
        attempts: profile.attempts,
        usernameOverride,
      },
    };
  };

  const planFromBase = (base: ConnectBase): ConnectPlan => {
    const size = makeSize(base.kind);
    return { base, ...size };
  };

  // Resolve an input host through ~/.ssh/config when enabled; null means no rule matched.
  const resolveOpenSshTarget = async (host: string, username?: string, port?: number): Promise<OpenSshTarget | null> => {
    if (!settingsRef.current.useOpenSshConfig) return null;
    const trimmed = host.trim();
    if (!trimmed) return null;
    try {
      const resolved = await backend.resolveSshTarget(trimmed, username?.trim() || undefined, port && port > 0 ? port : undefined);
      return resolved.matched ? resolved : null;
    } catch (err) {
      notify("error", "读取 OpenSSH 配置失败：" + asBackendError(err).message);
      return null;
    }
  };

  const planFromOpenSshTarget = (resolved: OpenSshTarget, options?: { name?: string; initialCommand?: string }): ConnectPlan => {
    const identity = resolved.identityFiles.find((path) => path.trim().length > 0);
    const username = (resolved.username ?? "").trim() || "root";
    const base: ConnectBase = {
      kind: "ssh",
      name: options?.name,
      host: resolved.host,
      port: resolved.port,
      username,
      authMethod: identity ? "key" : "password",
      privateKeyPath: identity,
      proxyJump: resolved.proxyJump.length > 0 ? resolved.proxyJump : undefined,
      initialCommand: options?.initialCommand,
    };
    return { base, ...makeSize("ssh") };
  };

  const seedSessionCwd = (sessionId: string, kind: SessionKind, username?: string, localProgram?: string, initialCwd?: string) => {
    if (kind === "local") {
      const state = createLocalCwdState(infoRef.current?.homeDir ?? "", infoRef.current?.os ?? "", localProgram);
      if (!state) return;
      if (initialCwd) {
        state.cwd = initialCwd;
        state.pinned = true;
      }
      sessionCwdRef.current.set(sessionId, state);
      setCwdRevision((version) => version + 1);
      return;
    }
    const state = createSshCwdState(username);
    if (initialCwd) {
      state.cwd = initialCwd;
      state.pinned = true;
    }
    sessionCwdRef.current.set(sessionId, state);
    setCwdRevision((version) => version + 1);
    void backend.getSshHomeDir(sessionId)
      .then((home) => {
        const current = sessionCwdRef.current.get(sessionId);
        if (current) {
          applyRemoteHome(current, home);
          setCwdRevision((version) => version + 1);
        }
      })
      .catch(() => undefined);
  };

  const trackSessionInput = (sessionId: string, data: string) => {
    const cwdState = sessionCwdRef.current.get(sessionId);
    if (!cwdState) return;
    const parsed = stripEscapeSequences(data);
    let buffer = commandLineRef.current.get(sessionId) ?? "";
    if (parsed.hadOtherEscape) buffer = "";
    for (const ch of parsed.text) {
      if (ch === "\r" || ch === "\n") {
        const line = buffer.trim();
        buffer = "";
        if (line && applyCwdFromCommand(cwdState, line)) {
          setCwdRevision((version) => version + 1);
        }
      } else if (ch === "\x7f" || ch === "\b") {
        buffer = buffer.slice(0, -1);
      } else if (ch === "\x03" || ch === "\x15" || ch === "\t") {
        buffer = "";
      } else if (ch >= " ") {
        buffer += ch;
      }
    }
    commandLineRef.current.set(sessionId, buffer);
  };

  const handleCwdHint = (sessionId: string, hint: string) => {
    const state = sessionCwdRef.current.get(sessionId);
    if (!state) return;
    let expanded = hint;
    if (hint === "~") expanded = state.home;
    else if (hint.startsWith("~/") || hint.startsWith("~\\")) {
      expanded = state.home.replace(/[\\/]+$/, "") + hint.slice(1);
    }
    const resolved = resolveCwdPath(state, expanded);
    if (!resolved || resolved === state.cwd) return;
    state.prev = state.cwd;
    state.cwd = resolved;
    setCwdRevision((version) => version + 1);
  };

  const addTab = (
    resp: { sessionId: string; title: string },
    base: ConnectBase,
    subtitle: string,
    cols: number,
    rows: number,
    replaceTabKey?: string,
    initialCwd?: string,
  ) => {
    const tab: SessionTab = {
      key: resp.sessionId,
      sessionId: resp.sessionId,
      title: resp.title || base.name || subtitle,
      subtitle,
      kind: base.kind,
      status: "connected",
      host: base.host,
      port: base.port,
      username: base.username,
      profileId: base.profileId,
      localShell: base.localShell,
      reconnectBase: { ...base, name: base.name },
      localSessionId: base.kind === "local" ? resp.sessionId : undefined,
      localBaseTitle: base.kind === "local" ? resp.title || base.name || subtitle : undefined,
      localBaseSubtitle: base.kind === "local" ? subtitle : undefined,
      localBaseOrigin: base.kind === "local" ? "local" : undefined,
      cols,
      rows,
    };
    const list = tabsRef.current;
    const replaceIndex = replaceTabKey ? list.findIndex((t) => t.key === replaceTabKey) : -1;
    let next: SessionTab[];
    let replaced: SessionTab | undefined;
    if (replaceIndex >= 0) {
      next = [...list];
      replaced = next[replaceIndex];
      next[replaceIndex] = tab;
    } else {
      next = [...list, tab];
    }
    tabsRef.current = next;
    setTabs(next);
    if (replaced) {
      localInputBuffersRef.current.delete(replaced.key);
      if (syncGroupRef.current.includes(replaced.key)) {
        const replacedKey = replaced.key;
        setSyncGroup((prev) => prev.map((key) => (key === replacedKey ? tab.key : key)));
      }
      void backend.closeSession(replaced.sessionId).catch(() => undefined);
    }
    seedSessionCwd(
      resp.sessionId,
      base.kind,
      base.username,
      base.kind === "local" ? shellById(infoRef.current, base.localShell)?.program : undefined,
      initialCwd,
    );
    activeKeyRef.current = tab.key;
    setActiveKey(tab.key);
  };

  // Attach a successful SSH connection to an existing local tab as an overlay.
  // The local shell session stays alive underneath so exiting SSH returns to the
  // same prompt (Xshell-style) without losing the local terminal buffer.
  const commitSshTab = (
    resp: { sessionId: string; title: string },
    base: ConnectBase,
    targetTitle: string,
    cols: number,
    rows: number,
    overlayTabKey?: string,
    initialCwd?: string,
  ) => {
    const list = tabsRef.current;
    const overlayIndex = overlayTabKey
      ? list.findIndex((t) => t.key === overlayTabKey && (t.kind === "local" ? t.status === "connected" : Boolean(t.localSessionId)))
      : -1;
    if (overlayIndex < 0) {
      addTab(resp, base, targetTitle, cols, rows, undefined, initialCwd);
      return;
    }
    const old = list[overlayIndex];
    const localSessionId = old.kind === "local" ? old.sessionId : old.localSessionId;
    if (!localSessionId) {
      addTab(resp, base, targetTitle, cols, rows, undefined, initialCwd);
      return;
    }
    const tab: SessionTab = {
      ...old,
      sessionId: resp.sessionId,
      title: resp.title || base.name || targetTitle,
      subtitle: targetTitle,
      kind: "ssh",
      status: "connected",
      host: base.host,
      port: base.port,
      username: base.username,
      profileId: base.profileId,
      localShell: old.localShell,
      reconnectBase: { ...base, name: base.name },
      localSessionId,
      localBaseTitle: old.localBaseTitle ?? (old.kind === "local" ? old.title : undefined),
      localBaseSubtitle: old.localBaseSubtitle ?? (old.kind === "local" ? old.subtitle : undefined),
      localBaseOrigin: old.localBaseOrigin ?? (old.kind === "local" ? "local" : "fallback"),
      sshDisconnected: false,
      lastSshCwd: undefined,
      exitReason: undefined,
      exitCode: null,
      cols,
      rows,
    };
    const next = [...list];
    next[overlayIndex] = tab;
    tabsRef.current = next;
    setTabs(next);
    seedSessionCwd(resp.sessionId, "ssh", base.username, undefined, initialCwd);
    activeKeyRef.current = tab.key;
    setActiveKey(tab.key);
  };

  const closeTabNow = useCallback(
    (key: string) => {
      const list = tabsRef.current;
      const idx = list.findIndex((t) => t.key === key);
      if (idx < 0) return;
      const tab = list[idx];
      localInputBuffersRef.current.delete(key);
      const next = list.filter((t) => t.key !== key);
      tabsRef.current = next;
      setTabs(next);
      if (activeKeyRef.current === key) {
        const nextActive = next[Math.min(idx, next.length - 1)]?.key ?? null;
        activeKeyRef.current = nextActive;
        setActiveKey(nextActive);
      }
      void backend.closeSession(tab.sessionId).catch(() => undefined);
      if (tab.localSessionId && tab.localSessionId !== tab.sessionId) {
        void backend.closeSession(tab.localSessionId).catch(() => undefined);
      }
    },
    [backend],
  );

  const requestCloseTab = useCallback(
    (key: string) => {
      const tab = tabsRef.current.find((t) => t.key === key);
      if (!tab) return;
      if (settingsRef.current.confirmOnClose && tab.status === "connected") {
        setConfirmState({
          title: "关闭标签页",
          icon: <Unplug size={18} />,
          message: (
            <>
              确定要关闭会话 <strong>“{tab.title}”</strong> 吗？该连接将会断开，终端中的输出不会保留。
            </>
          ),
          confirmLabel: "关闭标签",
          onConfirm: () => {
            setConfirmState(null);
            closeTabNow(key);
          },
        });
        return;
      }
      closeTabNow(key);
    },
    [closeTabNow],
  );

  const askSecret = useCallback((opts: SecretPromptOptions) => {
    return new Promise<{ secret: string; remember: boolean } | null>((resolve) => {
      setSecretPrompt({ opts, resolve });
    });
  }, []);

  const askHostKey = useCallback((info: HostKeyInfo, target: string) => {
    return new Promise<boolean>((resolve) => {
      setHostKeyPrompt({ info, target, resolve });
    });
  }, []);

  const resolveSecret = (value: string, remember: boolean) => {
    const entry = secretPrompt;
    if (!entry) return;
    setSecretPrompt(null);
    entry.resolve({ secret: value, remember });
  };

  const cancelSecret = () => {
    const entry = secretPrompt;
    if (!entry) return;
    setSecretPrompt(null);
    entry.resolve(null);
  };

  const resolveHostKey = (ok: boolean) => {
    const entry = hostKeyPrompt;
    if (!entry) return;
    setHostKeyPrompt(null);
    entry.resolve(ok);
  };

  const persistPromptSecret = async (profile: Profile | undefined, field: "password" | "passphrase", result: { secret: string; remember: boolean }) => {
    if (!profile) return;
    try {
      const hadSaved = field === "password" ? profile.hasPassword : profile.hasPassphrase;
      if (!result.remember && !hadSaved) return;
      const overrides: Partial<ProfileInput> = result.remember
        ? { rememberPassword: true, ...(field === "password" ? { password: result.secret } : { passphrase: result.secret }) }
        : { rememberPassword: false };
      const saved = await backend.saveProfile(profileToInput(profile, overrides));
      upsertProfileLocal(saved);
    } catch {
      // Failing to persist a credential must not break the active connection attempt.
    }
  };

  const demoHint = isPreview ? "演示模式：输入任意密码（例如 demo），输入 wrong 可模拟密码错误" : undefined;
  const demoPassphraseHint = isPreview ? "演示模式：输入任意口令（例如 demo），输入 wrong 可模拟口令错误" : undefined;

  // With autoTrustHostKeys on, a brand-new host key is trusted silently and the
  // fingerprint is still recorded in known_hosts after a successful login. Changed keys
  // always keep prompting so a swapped server cannot be accepted unnoticed.
  const shouldPromptHostKey = (info: HostKeyInfo) => info.status !== "new" || !settingsRef.current.autoTrustHostKeys;

  const runDefaultAttempts = async (
    plan: ConnectPlan,
    tries: DefaultAttemptsPlan,
    host: string,
    port: number,
    cols: number,
    rows: number,
  ) => {
    const hostPort = host + (port !== 22 ? ":" + port : "");
    const targetLabel = tries.configName + " · " + hostPort;
    let trustedFingerprint: string | undefined;
    setConnectingLabel("正在校验 " + host + ":" + port + " 的主机密钥…");
    const keyInfo = await backend.probeHost(host, port);
    if (keyInfo.status !== "known") {
      if (shouldPromptHostKey(keyInfo)) {
        const accepted = await askHostKey(keyInfo, targetLabel);
        if (!accepted) return;
      }
      trustedFingerprint = keyInfo.fingerprint;
    }
    const attempts = tries.attempts;
    let lastError = "认证未通过";
    for (let i = 0; i < attempts.length; i += 1) {
      const attempt = attempts[i];
      const username = (tries.usernameOverride && tries.usernameOverride.trim()) || attempt.username.trim();
      const authMethod: AuthMethod = attempt.authMethod === "key" ? "key" : "password";
      const keyPath = authMethod === "key" ? (attempt.privateKeyPath ?? "").trim() || undefined : undefined;
      if (!username) {
        lastError = "认证方式 " + (i + 1) + " 缺少用户名";
        continue;
      }
      const loginLabel = username + "@" + hostPort;
      let explicitPassword: string | undefined;
      let explicitPassphrase: string | undefined;
      let attemptFinished = false;
      for (let round = 0; round < 4 && !attemptFinished; round += 1) {
        setConnectingLabel("正在尝试认证方式 " + (i + 1) + "/" + attempts.length + "（" + username + " · " + authMethodLabel(authMethod) + "）…");
        const req: ConnectRequest = {
          kind: "ssh",
          name: plan.base.name,
          host,
          port,
          username,
          authMethod,
          password: explicitPassword,
          passphrase: explicitPassphrase,
          privateKeyPath: keyPath,
          defaultConfigId: tries.configId,
          defaultAttemptId: attempt.id,
          trustFingerprint: trustedFingerprint,
          cols,
          rows,
          initialCommand: plan.base.initialCommand,
        };
        try {
          const resp = await backend.connectSession(req);
          commitSshTab(
            resp,
            {
              ...plan.base,
              host,
              port,
              username,
              authMethod,
              privateKeyPath: keyPath,
              defaultConfigId: tries.configId,
              loginUsernameOverride: tries.usernameOverride?.trim() || undefined,
              name: plan.base.name,
            },
            loginLabel,
            cols,
            rows,
            plan.overlayTabKey,
            plan.initialCwd,
          );
          return;
        } catch (err) {
          const e = asBackendError(err);
          if (e.code === "HOST_KEY_UNTRUSTED") {
            const newInfo = await backend.probeHost(host, port);
            if (newInfo.status !== "known") {
              if (shouldPromptHostKey(newInfo)) {
                const accepted = await askHostKey(newInfo, targetLabel);
                if (!accepted) return;
              }
              trustedFingerprint = newInfo.fingerprint;
            } else {
              trustedFingerprint = undefined;
            }
            continue;
          }
          if (e.code === "AUTH_REQUIRED") {
            const result = await askSecret({
              title: "认证方式 " + (i + 1) + "/" + attempts.length + "：输入登录密码",
              message: loginLabel + " · 配置“" + tries.configName + "”",
              label: "登录密码",
              placeholder: demoHint,
              allowRemember: false,
              defaultRemember: false,
            });
            if (!result) return;
            explicitPassword = result.secret;
            continue;
          }
          if (e.code === "KEY_PASSPHRASE_REQUIRED") {
            const result = await askSecret({
              title: "认证方式 " + (i + 1) + "/" + attempts.length + "：输入私钥口令",
              message: loginLabel + " · " + (keyPath ?? "私钥"),
              label: "私钥口令",
              placeholder: demoPassphraseHint,
              allowRemember: false,
              defaultRemember: false,
              isPassphrase: true,
            });
            if (!result) return;
            explicitPassphrase = result.secret;
            continue;
          }
          if (e.code === "AUTH_FAILED" || e.code === "KEY_PASSPHRASE_INVALID" || e.code === "KEY_ERROR") {
            lastError = e.message;
            attemptFinished = true;
            break;
          }
          // Network or other non-authentication errors: switching credentials won't help.
          notify("error", e.message);
          return;
        }
      }
      if (!attemptFinished) {
        lastError = "未提供有效的登录凭据";
      }
    }
    const firstAttempt = attempts[0];
    const fallbackUsername = (tries.usernameOverride && tries.usernameOverride.trim()) || firstAttempt?.username.trim() || "";
    const initialAuthMethod: AuthMethod = firstAttempt?.authMethod === "key" ? "key" : "password";
    const initialKeyPath = initialAuthMethod === "key" ? firstAttempt?.privateKeyPath ?? null : null;
    setManualAuth({
      host,
      port,
      configName: tries.configName,
      initialUsername: fallbackUsername,
      initialAuthMethod,
      initialKeyPath,
      base: {
        kind: "ssh",
        name: plan.base.name,
        host,
        port,
        username: fallbackUsername,
        authMethod: initialAuthMethod,
        privateKeyPath: initialKeyPath ?? undefined,
        initialCommand: plan.base.initialCommand,
      },
      cols,
      rows,
      trustedFingerprint,
      overlayTabKey: plan.overlayTabKey,
      initialCwd: plan.initialCwd,
      notice:
        "配置“" + tries.configName + "”的 " + attempts.length + " 种认证方式均未登录成功" +
        (lastError ? "（" + lastError + "）" : "") +
        "。请选择密码或公钥认证，手动输入用户名和对应凭据。",
    });
  };

  const executePlan = async (plan: ConnectPlan) => {
    if (connectingRef.current) {
      notify("info", "已有连接正在进行，请稍候");
      return;
    }
    const base = plan.base;
    const cols = plan.cols;
    const rows = plan.rows;
    connectingRef.current = true;

    try {
      if (base.kind === "local") {
        const appInfo = infoRef.current;
        const shell = shellById(appInfo, base.localShell);
        const label = base.name || shell?.label || "本地终端";
        setConnectingLabel("正在打开 " + label + "…");
        const req: ConnectRequest = {
          kind: "local",
          name: label,
          cols,
          rows,
          localShell: base.localShell || shell?.id,
          initialCommand: base.initialCommand,
        };
        try {
          const resp = await backend.connectSession(req);
          addTab(resp, { ...base, localShell: base.localShell || shell?.id, name: label }, label + (shell?.program ? " · " + shell.program : ""), cols, rows, undefined, plan.initialCwd);
        } catch (err) {
          notify("error", asBackendError(err).message);
        }
        return;
      }

      const profile = base.profileId ? profilesRef.current.find((p) => p.id === base.profileId) : undefined;
      const host = (base.host ?? "").trim().replace(/^\[|\]$/g, "").toLowerCase();
      const port = base.port || 22;
      const proxyJump = base.proxyJump && base.proxyJump.length > 0 ? base.proxyJump : undefined;
      if (!host) {
        notify("error", "缺少主机地址");
        return;
      }
      if (plan.defaultAttempts) {
        await runDefaultAttempts(plan, plan.defaultAttempts, host, port, cols, rows);
        return;
      }
      const username = (base.username ?? "").trim();
      const authMethod: AuthMethod = base.authMethod === "key" ? "key" : "password";
      if (!username) {
        notify("error", "缺少用户名");
        return;
      }
      const targetLabel = username + "@" + host + (port !== 22 ? ":" + port : "");

      let secret: string | undefined = plan.secret;
      let passphrase: string | undefined = plan.passphrase;
      let trustedFingerprint: string | undefined;

      setConnectingLabel("正在准备连接 " + targetLabel + "…");

      if (authMethod === "password") {
        const hasStored = Boolean(profile?.rememberPassword && profile.hasPassword);
        if (!secret && !hasStored) {
          const result = await askSecret({
            title: "输入登录密码",
            message: targetLabel,
            label: "登录密码",
            placeholder: demoHint,
            allowRemember: Boolean(profile),
            defaultRemember: true,
          });
          if (!result) return;
          secret = result.secret;
          await persistPromptSecret(profile, "password", result);
        }
      }

      setConnectingLabel("正在校验 " + host + ":" + port + " 的主机密钥…");
      const keyInfo = await backend.probeHost(host, port, proxyJump);
      if (keyInfo.status !== "known") {
        if (shouldPromptHostKey(keyInfo)) {
          const accepted = await askHostKey(keyInfo, targetLabel);
          if (!accepted) return;
        }
        trustedFingerprint = keyInfo.fingerprint;
      }

      for (let attempt = 0; attempt < 4; attempt += 1) {
        setConnectingLabel("正在连接 " + targetLabel + "…");
        const req: ConnectRequest = {
          profileId: base.profileId,
          kind: "ssh",
          name: base.name,
          host,
          port,
          username,
          authMethod,
          password: secret,
          passphrase,
          privateKeyPath: base.privateKeyPath,
          trustFingerprint: trustedFingerprint,
          cols,
          rows,
          initialCommand: base.initialCommand,
          proxyJump,
        };
        try {
          const resp = await backend.connectSession(req);
          commitSshTab(
            resp,
            { ...base, host, port, username, authMethod, name: base.name },
            targetLabel,
            cols,
            rows,
            plan.overlayTabKey,
            plan.initialCwd,
          );
          return;
        } catch (err) {
          const e = asBackendError(err);
          if (e.code === "AUTH_REQUIRED" || (e.code === "AUTH_FAILED" && authMethod === "password")) {
            const result = await askSecret({
              title: e.code === "AUTH_FAILED" ? "密码错误，请重试" : "输入登录密码",
              message: targetLabel + (e.code === "AUTH_FAILED" ? " — " + e.message : ""),
              label: "登录密码",
              placeholder: demoHint,
              allowRemember: Boolean(profile),
              defaultRemember: true,
              error: e.code === "AUTH_FAILED" ? "认证未通过，请检查用户名或密码后重试" : undefined,
            });
            if (!result) return;
            secret = result.secret;
            await persistPromptSecret(profile, "password", result);
            continue;
          }
          if (e.code === "KEY_PASSPHRASE_REQUIRED" || e.code === "KEY_PASSPHRASE_INVALID") {
            const wrong = e.code === "KEY_PASSPHRASE_INVALID";
            const result = await askSecret({
              title: wrong ? "私钥口令错误，请重试" : "输入私钥口令",
              message: targetLabel + (wrong ? " — " + e.message : ""),
              label: "私钥口令",
              placeholder: demoPassphraseHint,
              allowRemember: Boolean(profile),
              defaultRemember: true,
              error: wrong ? "私钥口令不正确，或私钥格式无效" : undefined,
              isPassphrase: true,
            });
            if (!result) return;
            passphrase = result.secret;
            await persistPromptSecret(profile, "passphrase", result);
            continue;
          }
          if (e.code === "HOST_KEY_UNTRUSTED") {
            const newInfo = await backend.probeHost(host, port, proxyJump);
            if (newInfo.status !== "known") {
              if (shouldPromptHostKey(newInfo)) {
                const accepted = await askHostKey(newInfo, targetLabel);
                if (!accepted) return;
              }
              trustedFingerprint = newInfo.fingerprint;
            } else {
              trustedFingerprint = undefined;
            }
            continue;
          }
          notify("error", e.message);
          return;
        }
      }
      notify("error", "认证重试次数过多，已取消连接");
    } catch (err) {
      notify("error", asBackendError(err).message);
    } finally {
      connectingRef.current = false;
      setConnectingLabel(null);
    }
  };

  const openNewDialog = useCallback(() => {
    pendingOverlayTabKeyRef.current = null;
    dialogSeq.current += 1;
    setDialog({ id: dialogSeq.current, mode: "new" });
  }, []);

  const openEditDialog = useCallback((profile: Profile) => {
    pendingOverlayTabKeyRef.current = null;
    dialogSeq.current += 1;
    setDialog({ id: dialogSeq.current, mode: "edit", profile });
  }, []);

  const openQuickDialog = useCallback((target: QuickTarget) => {
    dialogSeq.current += 1;
    setDialog({ id: dialogSeq.current, mode: "quick", quickInitial: { host: target.host, port: target.port, username: target.username } });
  }, []);

  // Quick connect: use the active, enabled default configuration to connect directly,
  // trying its authentication attempts in order (without creating a saved session).
  // If defaults are disabled or have no attempt, fall back to the connection dialog.
  const handleQuickTarget = (target: QuickTarget, overlayTabKey?: string) => {
    void (async () => {
      const resolved = await resolveOpenSshTarget(target.host, target.username, target.port);
      if (resolved) {
        pendingOverlayTabKeyRef.current = null;
        const plan = planFromOpenSshTarget(resolved);
        plan.overlayTabKey = overlayTabKey;
        void executePlan(plan);
        return;
      }
      const state = defaultsRef.current;
      const config = state.enabled ? activeDefaultsProfile(state) : null;
      if (!config || config.attempts.length === 0) {
        pendingOverlayTabKeyRef.current = overlayTabKey ?? null;
        openQuickDialog(target);
        return;
      }
      pendingOverlayTabKeyRef.current = null;
      const port = target.port ?? (config.port || 22);
      const plan = planFromDefaultConfig(config, target.host.trim(), port, {
        usernameOverride: target.username?.trim() || undefined,
      });
      plan.overlayTabKey = overlayTabKey;
      void executePlan(plan);
    })();
  };

  handleQuickTargetRef.current = handleQuickTarget;
  const hasConnectedLocalTab = tabs.some((tab) => tab.kind === "local" && tab.status === "connected");
  useEffect(() => {
    if (isPreview || !hasConnectedLocalTab) return;
    let cancelled = false;
    let timer: number | null = null;
    const poll = async () => {
      try {
        const requests = await backend.takeLocalSshRequests();
        if (!cancelled) {
          for (const request of requests) {
            const source = tabsRef.current.find((t) => t.sessionId === request.sessionId);
            if (!source || source.kind !== "local" || source.status !== "connected") continue;
            const target = parseLocalSshCommand(request.command);
            if (!target) continue;
            localInputBuffersRef.current.delete(source.key);
            handleQuickTargetRef.current?.(target, source.key);
          }
        }
      } catch {
        // Ignore transient polling errors.
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 200);
    };
    timer = window.setTimeout(() => void poll(), 120);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [backend, hasConnectedLocalTab]);

  const applyDefaultsState = (state: SessionDefaultsState) => {
    defaultsRef.current = state;
    setDefaultsState(state);
  };

  const handleSaveDefaultProfile = async (input: SessionDefaultsProfileInput): Promise<SessionDefaultsState> => {
    const state = await backend.saveSessionDefaultsProfile(input);
    applyDefaultsState(state);
    notify("success", "默认配置已保存");
    return state;
  };

  const handleDeleteDefaultProfile = async (id: string): Promise<SessionDefaultsState> => {
    const state = await backend.deleteSessionDefaultsProfile(id);
    applyDefaultsState(state);
    notify("success", "默认配置已删除");
    return state;
  };

  const handleSetDefaultsEnabled = async (enabled: boolean): Promise<SessionDefaultsState> => {
    const state = await backend.setSessionDefaultsEnabled(enabled);
    applyDefaultsState(state);
    return state;
  };

  const handleSetActiveDefault = async (id: string): Promise<SessionDefaultsState> => {
    const state = await backend.setActiveSessionDefaults(id);
    applyDefaultsState(state);
    return state;
  };

  const handleConnectProfile = (profile: Profile) => {
    void executePlan(planFromProfile(profile));
  };

  const handleLocalQuick = (shellId?: string) => {
    const shell = shellById(infoRef.current, shellId);
    void executePlan({ base: { kind: "local", localShell: shell?.id }, ...makeSize("local") });
  };

  const handleConnectOpenSshAlias = (alias: string) => {
    void (async () => {
      const resolved = await resolveOpenSshTarget(alias);
      if (!resolved) {
        notify("error", "OpenSSH 配置未能解析主机 " + alias);
        return;
      }
      setSettingsOpen(false);
      void executePlan(planFromOpenSshTarget(resolved));
    })();
  };

  const handleQuickConnectFromDialog = (input: ProfileInput) => {
    setDialog(null);
    const overlayTabKey = pendingOverlayTabKeyRef.current ?? undefined;
    pendingOverlayTabKeyRef.current = null;
    void (async () => {
      // OpenSSH config aliases / Match rules take precedence over the dialog's
      // prefilled defaults, matching what "ssh <host>" does on the command line.
      if (input.kind === "ssh" && input.host.trim()) {
        const resolved = await resolveOpenSshTarget(input.host);
        if (resolved) {
          const plan = planFromOpenSshTarget(resolved, {
            name: input.name.trim() || undefined,
            initialCommand: input.initialCommand ?? undefined,
          });
          plan.overlayTabKey = overlayTabKey;
          void executePlan(plan);
          return;
        }
      }
      // When the dialog still carries the active default configuration's first attempt
      // (same username / auth method / key file, no password or passphrase typed), use
      // the whole ordered attempt list. Editing any login field or typing a secret turns
      // this into a single-attempt ad-hoc connection.
      if (input.kind === "ssh" && input.host.trim()) {
        const state = defaultsRef.current;
        const config = state.enabled ? activeDefaultsProfile(state) : null;
        const first = config?.attempts[0];
        if (config && first) {
          const sameLogin =
            input.username.trim() === first.username.trim() &&
            input.authMethod === first.authMethod &&
            (first.authMethod === "password" ||
              (input.privateKeyPath ?? "").trim() === (first.privateKeyPath ?? "").trim());
          const explicitSecret = input.authMethod === "password" ? Boolean(input.password) : Boolean(input.passphrase);
          if (sameLogin && !explicitSecret) {
            const plan = planFromDefaultConfig(config, input.host.trim(), input.port || config.port || 22, {
              name: input.name.trim() || undefined,
              initialCommand: input.initialCommand ?? undefined,
            });
            plan.overlayTabKey = overlayTabKey;
            void executePlan(plan);
            return;
          }
        }
      }
      const base: ConnectBase = {
        kind: input.kind,
        name: input.name.trim() || undefined,
        host: input.host.trim() || undefined,
        port: input.port,
        username: input.username.trim() || undefined,
        authMethod: input.authMethod,
        privateKeyPath: input.privateKeyPath ?? undefined,
        localShell: input.localShell ?? undefined,
        initialCommand: input.initialCommand ?? undefined,
      };
      const plan: ConnectPlan = {
        base,
        ...makeSize(input.kind),
        secret: input.authMethod === "password" ? input.password ?? undefined : undefined,
        passphrase: input.authMethod === "key" ? input.passphrase ?? undefined : undefined,
        overlayTabKey: input.kind === "ssh" ? overlayTabKey : undefined,
      };
      void executePlan(plan);
    })();
  };

  const handleProfileSaved = (profile: Profile, connect: boolean) => {
    setDialog(null);
    upsertProfileLocal(profile);
    if (connect) {
      void executePlan(planFromProfile(profile));
    } else {
      notify("success", "会话“" + profile.name + "”已保存");
    }
  };

  const handleProfileDeletedFromDialog = (profile: Profile) => {
    setDialog(null);
    removeProfileLocal(profile.id);
    notify("success", "会话“" + profile.name + "”已删除");
  };

  const requestDeleteProfile = (profile: Profile) => {
    setConfirmState({
      title: "删除会话",
      icon: <Unplug size={18} />,
      danger: true,
      message: (
        <>
          确定要删除会话 <strong>“{profile.name}”</strong> 吗？保存的密码也会一并清除。已打开的终端标签不受影响。
        </>
      ),
      confirmLabel: "删除会话",
      onConfirm: () => {
        setConfirmState(null);
        void (async () => {
          try {
            await backend.deleteProfile(profile.id);
            removeProfileLocal(profile.id);
            notify("success", "会话“" + profile.name + "”已删除");
          } catch (err) {
            notify("error", asBackendError(err).message);
          }
        })();
      },
    });
  };

  const handleReconnect = (tab: SessionTab) => {
    const base = tab.reconnectBase;
    closeTabNow(tab.key);
    if (base?.profileId) {
      const profile = profilesRef.current.find((p) => p.id === base.profileId);
      if (profile) {
        void executePlan(planFromProfile(profile));
        return;
      }
    }
    if (base?.defaultConfigId && base.host) {
      const config = defaultsRef.current.profiles.find((p) => p.id === base.defaultConfigId);
      if (config && config.attempts.length > 0) {
        void executePlan(
          planFromDefaultConfig(config, base.host, base.port || config.port || 22, {
            name: base.name,
            initialCommand: base.initialCommand,
            usernameOverride: base.loginUsernameOverride,
          }),
        );
        return;
      }
    }
    if (base) {
      void executePlan(planFromBase(base));
    } else {
      notify("error", "缺少重连信息，请从左侧会话列表重新连接");
    }
  };

  const handleDuplicateTab = (tab: SessionTab) => {
    if (tab.status === "closed") {
      notify("info", "该会话已关闭，无法复制");
      return;
    }
    if (connectingRef.current) {
      notify("info", "已有连接正在进行，请稍候");
      return;
    }
    const cwd = sessionCwdRef.current.get(tab.sessionId)?.cwd;
    if (tab.kind === "ssh") {
      const base = tab.reconnectBase;
      if (!base) {
        notify("error", "缺少会话连接信息，无法复制会话");
        return;
      }
      const initialCommand = cwd ? buildSshCdCommand(cwd) : base.initialCommand;
      if (base.profileId) {
        const profile = profilesRef.current.find((p) => p.id === base.profileId);
        if (profile) {
          const plan = planFromProfile(profile);
          plan.base = { ...plan.base, initialCommand };
          plan.initialCwd = cwd;
          void executePlan(plan);
          return;
        }
      }
      if (base.defaultConfigId && base.host) {
        const config = defaultsRef.current.profiles.find((p) => p.id === base.defaultConfigId);
        if (config && config.attempts.length > 0) {
          const plan = planFromDefaultConfig(config, base.host, base.port || config.port || 22, {
            name: base.name,
            initialCommand,
            usernameOverride: base.loginUsernameOverride,
          });
          plan.initialCwd = cwd;
          void executePlan(plan);
          return;
        }
      }
      if (base.host) {
        const plan = planFromBase(base);
        plan.base = { ...plan.base, initialCommand };
        plan.initialCwd = cwd;
        void executePlan(plan);
        return;
      }
      notify("error", "缺少会话连接信息，无法复制会话");
      return;
    }
    const shell = shellById(infoRef.current, tab.localShell);
    const initialCommand = buildLocalCdCommand(shell?.program, cwd, infoRef.current?.os);
    const base: ConnectBase = {
      kind: "local",
      localShell: tab.localShell ?? shell?.id,
      name: shell?.label || tab.localBaseTitle || tab.title || "本地终端",
      initialCommand,
    };
    void executePlan({ base, ...makeSize("local"), initialCwd: cwd });
  };

  const handleReconnectShortcut = () => {
    const tab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
    if (!tab) return;
    if (tab.status === "closed") {
      if (tab.reconnectBase?.kind === "ssh") handleReconnect(tab);
      else notify("info", "当前标签没有可重连的 SSH 会话");
      return;
    }
    if (tab.kind === "ssh" && tab.status === "connected") {
      notify("info", "当前 SSH 会话已连接；断线后可按 Ctrl+Shift+R 重连");
      return;
    }
    const base = tab.reconnectBase;
    if (!base || base.kind !== "ssh" || !base.host) {
      notify("info", "当前本地终端没有可重连的 SSH 会话");
      return;
    }
    if (connectingRef.current) {
      notify("info", "已有连接正在进行，请稍候");
      return;
    }
    const cwd = tab.lastSshCwd;
    const initialCommand = cwd ? buildSshCdCommand(cwd) : base.initialCommand;
    let plan: ConnectPlan | null = null;
    if (base.profileId) {
      const profile = profilesRef.current.find((p) => p.id === base.profileId);
      if (profile) {
        plan = planFromProfile(profile);
        plan.base = { ...plan.base, initialCommand };
        plan.initialCwd = cwd;
      }
    }
    if (!plan && base.defaultConfigId) {
      const config = defaultsRef.current.profiles.find((p) => p.id === base.defaultConfigId);
      if (config && config.attempts.length > 0) {
        plan = planFromDefaultConfig(config, base.host, base.port || config.port || 22, {
          name: base.name,
          initialCommand,
          usernameOverride: base.loginUsernameOverride,
        });
        plan.initialCwd = cwd;
      }
    }
    if (!plan) {
      plan = planFromBase(base);
      plan.base = { ...plan.base, initialCommand };
      plan.initialCwd = cwd;
    }
    if (tab.kind === "local") plan.overlayTabKey = tab.key;
    void executePlan(plan);
  };
  reconnectShortcutRef.current = handleReconnectShortcut;

  const cycleTab = useCallback((direction: number) => {
    const list = tabsRef.current;
    if (list.length === 0) return;
    const idx = list.findIndex((t) => t.key === activeKeyRef.current);
    const nextIdx = idx < 0 ? 0 : (idx + direction + list.length) % list.length;
    const nextKey = list[nextIdx].key;
    activeKeyRef.current = nextKey;
    setActiveKey(nextKey);
  }, []);

  // Global keyboard shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const ctrl = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (ctrl && event.shiftKey && !event.altKey && key === "r") {
        event.preventDefault();
        event.stopPropagation();
        if (!modalRef.current) reconnectShortcutRef.current();
        return;
      }
      if (modalRef.current) return;
      if (!ctrl) return;
      const fMatch = /^F([1-9]|1[0-2])$/i.exec(event.key);
      if (fMatch && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        const index = Number(fMatch[1]) - 1;
        const snippet = snippetsRef.current[index];
        if (snippet) {
          sendSnippetRef.current(snippet);
        } else {
          notify("info", "尚未添加快捷命令 " + (index + 1) + "（Ctrl+F" + (index + 1) + "）");
        }
        return;
      }
      if (event.shiftKey && key === "t") {
        event.preventDefault();
        openNewDialog();
      } else if (event.shiftKey && key === "w") {
        event.preventDefault();
        const current = activeKeyRef.current;
        if (current) requestCloseTab(current);
      } else if (event.key === "Tab") {
        event.preventDefault();
        cycleTab(event.shiftKey ? -1 : 1);
      } else if (event.key === ",") {
        event.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cycleTab, openNewDialog, requestCloseTab, notify]);

  // Close any stale modal state when the connection finishes.
  useEffect(() => {
    activeTabForCloseRef.current = activeTab;
  }, [activeTab]);

  // Terminal input goes through here so a synced session can broadcast the same
  // keystrokes / paste data to every other connected member of the sync group.
  const sendSessionInput = async (sessionId: string, data: string) => {
    const tabsNow = tabsRef.current;
    const source = tabsNow.find((t) => t.sessionId === sessionId) ?? tabsNow.find((t) => t.key === sessionId);
    // Input from a terminal that has just been replaced/closed is stale; ignore it.
    if (!source) return;
    trackSessionInput(source.sessionId, data);
    let targets: SessionTab[] = [];
    if (source && syncEnabledRef.current && syncGroupRef.current.includes(source.key)) {
      const members = tabsNow.filter((t) => t.status === "connected" && syncGroupRef.current.includes(t.key));
      if (members.length >= 2) {
        targets = members.filter((t) => t.key !== source.key);
      }
    }
    // Local shells (including the automatic fallback after an SSH exit) intercept a
    // simple "ssh ..." command typed at the prompt and connect through RustShell, so
    // the resulting session has the same SFTP/monitor/default-config features as
    // quick connect. Commands with unsupported ssh options or multiple targets fall
    // through to the system ssh client; ping/ipconfig etc. run normally in the shell.
    const shellProgram = source.kind === "local" ? shellById(infoRef.current, source.localShell)?.program : undefined;
    const shellUsesMiddleware = source.kind === "local" && !isPreview && localShellUsesSshShim(shellProgram);
    if (source && source.kind === "local" && targets.length === 0 && !shellUsesMiddleware) {
      const parsedInput = stripEscapeSequences(data);
      if (parsedInput.hadOtherEscape) {
        // Arrow keys / history recall / other line editing makes the prompt content unknown.
        localInputBuffersRef.current.set(source.key, "");
      }
      const cleanedData = parsedInput.text;
      if (cleanedData) {
        const existing = localInputBuffersRef.current.get(source.key) ?? "";
        const isSingleEnter = cleanedData === "\r" || cleanedData === "\n";
        if (isSingleEnter) {
          localInputBuffersRef.current.delete(source.key);
          const sshTarget = existing.trim() ? parseLocalSshCommand(existing) : null;
          if (sshTarget) {
            // The command text was already sent to the local shell (echoed). Clear the
            // unexecuted line with Ctrl+C so cancelling the RustShell connection flow
            // and pressing Enter again cannot accidentally launch system ssh on it.
            void backend.sendInput(sessionId, "\x03").catch(() => undefined);
            // Overlay the SSH session in this local tab; the local shell stays alive underneath.
            handleQuickTarget(sshTarget, source.key);
            return;
          }
        } else if (cleanedData.includes("\r") || cleanedData.includes("\n")) {
          // A paste or multi-line chunk: if its first line is a simple ssh command and
          // nothing follows, intercept before sending anything to the local shell.
          localInputBuffersRef.current.delete(source.key);
          const newlineIndex = cleanedData.search(/[\r\n]/);
          const firstLine = (existing + cleanedData.slice(0, newlineIndex)).trim();
          const rest = cleanedData.slice(newlineIndex).replace(/^[\r\n]+/, "");
          const sshTarget = firstLine ? parseLocalSshCommand(firstLine) : null;
          if (sshTarget && rest.trim() === "") {
            // If a typed prefix was already echoed in the shell, clear that line too.
            // (When the whole pasted chunk contains the command, nothing was sent yet.)
            if (existing.trim()) {
              void backend.sendInput(sessionId, "\x03").catch(() => undefined);
            }
            // Overlay the SSH session in this local tab; the local shell stays alive underneath.
            handleQuickTarget(sshTarget, source.key);
            return;
          }
        } else {
          localInputBuffersRef.current.set(source.key, updateLocalLineBuffer(existing, cleanedData));
        }
      }
    }
    for (const target of targets) trackSessionInput(target.sessionId, data);
    const results = await Promise.allSettled([
      backend.sendInput(sessionId, data),
      ...targets.map((t) => backend.sendInput(t.sessionId, data)),
    ]);
    if (results[0].status === "rejected") throw results[0].reason;
    const failed = results.slice(1).filter((r) => r.status === "rejected").length;
    if (failed > 0) {
      const now = Date.now();
      if (now - syncErrorAtRef.current > 3000) {
        syncErrorAtRef.current = now;
        notify("error", "同步输入有 " + failed + " 个会话发送失败，请检查这些会话是否已断开");
      }
    }
  };

  const openSyncDialog = () => setSyncDialogOpen(true);

  const applySyncSelection = (enabled: boolean, keys: string[]) => {
    const connectedKeys = new Set(tabsRef.current.filter((t) => t.status === "connected").map((t) => t.key));
    const nextGroup = keys.filter((key) => connectedKeys.has(key));
    setSyncGroup(nextGroup);
    setSyncEnabled(enabled);
  };

  const addActiveTabToSync = () => {
    const key = activeKeyRef.current;
    if (!key) return;
    const tab = tabsRef.current.find((t) => t.key === key);
    if (!tab || tab.status !== "connected") return;
    setSyncGroup((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setSyncEnabled(true);
  };

  // Remove only the current session from the sync group; other members keep syncing.
  const removeActiveTabFromSync = () => {
    const key = activeKeyRef.current;
    if (!key) return;
    const connectedKeys = new Set(tabsRef.current.filter((t) => t.status === "connected").map((t) => t.key));
    const nextGroup = syncGroupRef.current.filter((k) => k !== key && connectedKeys.has(k));
    setSyncGroup(nextGroup);
    // Sync mode stays on so this session (or another active session) can be added back.
  };

  const sendSnippet = (snippet: Snippet) => {
    const tab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
    if (!tab || tab.status !== "connected") {
      notify("info", "请先连接一个会话，再插入快捷命令");
      return;
    }
    // Insert the command without pressing Enter so arguments can be appended;
    // add one trailing space when the stored command does not already end with
    // whitespace to keep the cursor ready for parameters.
    const insert = /\s$/.test(snippet.command) ? snippet.command : snippet.command + " ";
    void sendSessionInput(tab.sessionId, insert)
      .then(() => {
        const el = document.querySelector<HTMLElement>(".terminal-pane.is-active .xterm-helper-textarea");
        el?.focus();
      })
      .catch((err) => notify("error", asBackendError(err).message));
  };

  sendSnippetRef.current = sendSnippet;

  const submitManualAuth = async (creds: ManualAuthCredentials) => {
    const entry = manualAuth;
    if (!entry || entry.busy) return;
    const username = creds.username.trim();
    const keyPath = creds.authMethod === "key" ? (creds.privateKeyPath ?? "").trim() || undefined : undefined;
    setManualAuth((prev) => (prev ? { ...prev, busy: true, error: undefined, username } : prev));
    try {
      const resp = await backend.connectSession({
        kind: "ssh",
        name: entry.base.name,
        host: entry.host,
        port: entry.port,
        username,
        authMethod: creds.authMethod,
        password: creds.authMethod === "password" ? creds.password : undefined,
        passphrase: creds.authMethod === "key" ? creds.passphrase : undefined,
        privateKeyPath: keyPath,
        trustFingerprint: entry.trustedFingerprint,
        cols: entry.cols,
        rows: entry.rows,
        initialCommand: entry.base.initialCommand,
      });
      commitSshTab(
        resp,
        {
          ...entry.base,
          host: entry.host,
          port: entry.port,
          username,
          authMethod: creds.authMethod,
          privateKeyPath: keyPath,
          defaultConfigId: undefined,
          loginUsernameOverride: undefined,
        },
        username + "@" + entry.host + (entry.port !== 22 ? ":" + entry.port : ""),
        entry.cols,
        entry.rows,
        entry.overlayTabKey,
        entry.initialCwd,
      );
      setManualAuth(null);
    } catch (err) {
      const e = asBackendError(err);
      if (e.code === "HOST_KEY_UNTRUSTED") {
        const targetLabel = entry.configName + " · " + entry.host + (entry.port !== 22 ? ":" + entry.port : "");
        try {
          const info = await backend.probeHost(entry.host, entry.port);
          const accepted = await askHostKey(info, targetLabel);
          setManualAuth((prev) =>
            prev
              ? accepted
                ? { ...prev, busy: false, trustedFingerprint: info.fingerprint, error: undefined, username }
                : { ...prev, busy: false, error: "未信任服务器主机密钥，无法继续连接", username }
              : prev,
          );
        } catch (probeErr) {
          setManualAuth((prev) => (prev ? { ...prev, busy: false, error: asBackendError(probeErr).message, username } : prev));
        }
        return;
      }
      setManualAuth((prev) => (prev ? { ...prev, busy: false, error: e.message, username } : prev));
    }
  };

  const addSnippet = (name: string, command: string) => {
    const index = snippetsRef.current.length;
    setSnippets((prev) => [...prev, { id: uid("snippet"), name, command }]);
    notify(
      "success",
      "已添加快捷命令“" + name + "”" + (index < 12 ? "（快捷键 Ctrl+F" + (index + 1) + "）" : "（超过 12 个，暂无键盘快捷键）"),
    );
  };

  const deleteSnippet = (id: string) => {
    setSnippets((prev) => prev.filter((s) => s.id !== id));
  };

  const handleSettingsChange = (next: SettingsType) => {
    setSettings(next);
  };

  if (!ready) {
    return (
      <div className="splash">
        <div className="splash-mark"><Logo size={58} /></div>
        <div className="splash-name">RustShell</div>
        <div className="splash-sub"><span className="spinner-dot" /> 正在启动…</div>
      </div>
    );
  }

  if (initError) {
    return (
      <div className="splash">
        <div className="splash-mark"><Logo size={58} /></div>
        <div className="splash-name">无法启动 RustShell</div>
        <div className="splash-error-text">{initError}</div>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>重试</button>
      </div>
    );
  }

  const activeProfileId = activeTab?.profileId;
  const activeDefaults = effectiveSessionDefaults(defaultsState);
  const activeDefaultsConfig = activeDefaults ? activeDefaultsProfile(defaultsState) : null;
  const activeQuickConfig = activeDefaultsConfig && activeDefaultsConfig.attempts.length > 0 ? activeDefaultsConfig : null;
  const connectedSyncKeys = tabs.filter((tab) => tab.status === "connected" && syncGroup.includes(tab.key)).map((tab) => tab.key);
  const syncMemberCount = connectedSyncKeys.length;
  const syncActive = syncEnabled && syncMemberCount >= 2;
  const activeInSyncGroup = Boolean(activeKey && connectedSyncKeys.includes(activeKey));

  return (
    <div className="app-shell">
      <TopBar
        isPreview={isPreview}
        sidebarOpen={sidebarOpen}
        sftpOpen={sftpOpen}
        snippetsOpen={snippetsOpen}
        connectingLabel={connectingLabel}
        activeIsSsh={activeTab?.kind === "ssh" && activeTab?.status === "connected"}
        quickPlaceholder={quickConnectPlaceholderForProfile(activeQuickConfig)}
        quickDirect={Boolean(activeQuickConfig)}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToggleSftp={() => setSftpOpen((v) => !v)}
        onToggleSnippets={() => setSnippetsOpen((v) => !v)}
        onOpenSettings={() => setSettingsOpen(true)}
        onNewSession={openNewDialog}
        onQuickConnect={handleQuickTarget}
        onInvalidQuick={(message) => notify("error", message)}
      />

      {isPreview && !bannerClosed && (
        <div className="preview-banner" role="note">
          <Info size={14} />
          <span>浏览器预览模式：当前界面由模拟后端驱动，仅用于体验交互与布局。桌面版会连接真实的 SSH 服务器与本地 Shell。</span>
          <button className="preview-banner-close" onClick={() => setBannerClosed(true)} title="关闭提示" aria-label="关闭提示">
            <X size={13} />
          </button>
        </div>
      )}

      <div className="app-body">
        {sidebarOpen && (
          <Sidebar
            info={info}
            profiles={profiles}
            activeProfileId={activeProfileId}
            connectedProfileIds={connectedProfileIds}
            connectingLabel={connectingLabel}
            onConnectProfile={handleConnectProfile}
            onEditProfile={openEditDialog}
            onDeleteProfile={requestDeleteProfile}
            onNewProfile={openNewDialog}
            onLocalQuick={handleLocalQuick}
          />
        )}

        <main className="workspace">
          <TabBar
            tabs={tabs}
            activeKey={activeKey}
            onSelect={setActiveKey}
            onClose={requestCloseTab}
            onNew={openNewDialog}
            onDuplicate={handleDuplicateTab}
            syncEnabled={syncEnabled}
            syncActive={syncActive}
            syncKeys={connectedSyncKeys}
            syncCount={syncMemberCount}
            onOpenSync={openSyncDialog}
          />

          {syncEnabled && (
            <div className={"sync-banner" + (syncActive ? " is-active" : "")} role="status">
              <Link2 size={13} />
              <span className="sync-banner-text">
                {syncActive
                  ? "同步输入已开启 · 组内 " + syncMemberCount + " 个会话" + (activeInSyncGroup ? "，在任一已选会话中输入会同时发送给其他 " + (syncMemberCount - 1) + " 个会话" : "（当前会话未加入）")
                  : "同步输入已开启 · 已选 " + syncMemberCount + " 个会话，至少需要 2 个已连接会话才能同步（可将当前会话加入或打开管理）"}
              </span>
              <div className="sync-banner-actions">
                {syncEnabled && !activeInSyncGroup && activeTab?.status === "connected" && (
                  <button type="button" className="sync-banner-btn" onClick={addActiveTabToSync}>加入当前会话</button>
                )}
                {syncEnabled && activeInSyncGroup && (
                  <button type="button" className="sync-banner-btn" onClick={removeActiveTabFromSync}>关闭当前会话同步</button>
                )}
                <button type="button" className="sync-banner-btn" onClick={openSyncDialog}>管理</button>
                <button type="button" className="sync-banner-btn is-close" onClick={() => setSyncEnabled(false)}>
                  <Link2Off size={12} /> 关闭同步
                </button>
              </div>
            </div>
          )}

          <div className="workspace-body">
            <div className="terminal-column">
              <div className="terminal-stack">
                {tabs.length === 0 ? (
                  <Welcome info={info} onNewSession={openNewDialog} onLocalQuick={handleLocalQuick} />
                ) : (
                  tabs.map((tab) => {
                    if (!tab.localSessionId) {
                      return (
                        <TerminalPane
                          key={tab.key}
                          backend={backend}
                          tab={tab}
                          active={tab.key === activeKey}
                          settings={settings}
                          registerTerminalHandler={registerTerminalHandler}
                          onInput={sendSessionInput}
                          onResize={updateTabSize}
                          onCloseTab={requestCloseTab}
                          onReconnect={handleReconnect}
                          onNotify={notify}
                          onCwdHint={handleCwdHint}
                        />
                      );
                    }
                    const localTab: SessionTab = {
                      ...tab,
                      key: tab.key,
                      sessionId: tab.localSessionId,
                      title: tab.localBaseTitle || "本地终端",
                      subtitle: tab.localBaseSubtitle || "",
                      kind: "local",
                      status: "connected",
                      exitReason: undefined,
                      exitCode: null,
                      sshDisconnected: false,
                    };
                    return (
                      <Fragment key={tab.key}>
                        <TerminalPane
                          key={tab.key + ":local"}
                          backend={backend}
                          tab={localTab}
                          active={tab.key === activeKey && tab.kind === "local"}
                          settings={settings}
                          registerTerminalHandler={registerTerminalHandler}
                          onInput={sendSessionInput}
                          onResize={updateTabSize}
                          onCloseTab={requestCloseTab}
                          onReconnect={handleReconnect}
                          onNotify={notify}
                          onCwdHint={handleCwdHint}
                        />
                        {tab.kind === "ssh" && (
                          <TerminalPane
                            key={tab.key + ":ssh"}
                            backend={backend}
                            tab={tab}
                            active={tab.key === activeKey}
                            settings={settings}
                            registerTerminalHandler={registerTerminalHandler}
                            onInput={sendSessionInput}
                            onResize={updateTabSize}
                            onCloseTab={requestCloseTab}
                            onReconnect={handleReconnect}
                            onNotify={notify}
                            onCwdHint={handleCwdHint}
                          />
                        )}
                      </Fragment>
                    );
                  })
                )}
              </div>
              {snippetsOpen && (
                <SnippetsBar
                  snippets={snippets}
                  activeTab={activeTab}
                  onSend={sendSnippet}
                  onAdd={() => setSnippetDialogOpen(true)}
                  onDelete={deleteSnippet}
                />
              )}
            </div>

            {sftpOpen && (
              <SftpPanel
                key={activeTab?.sessionId ?? "no-session"}
                backend={backend}
                tab={activeTab}
                currentCwd={activeSshCwd}
                onClose={() => setSftpOpen(false)}
                onNotify={notify}
              />
            )}
          </div>
        </main>
      </div>

      <StatusBar activeTab={activeTab} info={info} isPreview={isPreview} tabCount={tabs.length} />

      {dialog && info && (
        <ConnectionDialog
          key={dialog.id}
          backend={backend}
          info={info}
          profiles={profiles}
          initial={dialog.mode === "edit" ? dialog.profile : null}
          quickInitial={dialog.mode === "quick" ? dialog.quickInitial : null}
          defaults={activeDefaults ?? EMPTY_SESSION_DEFAULTS}
          defaultsLabel={activeDefaultsConfig?.name ?? null}
          defaultsAttemptCount={activeDefaultsConfig?.attempts.length ?? 0}
          onClose={() => setDialog(null)}
          onSaved={handleProfileSaved}
          onQuickConnect={handleQuickConnectFromDialog}
          onDeleted={handleProfileDeletedFromDialog}
        />
      )}

      {settingsOpen && info && (
        <SettingsDialog
          backend={backend}
          settings={settings}
          info={info}
          defaultsState={defaultsState}
          onChange={handleSettingsChange}
          onSaveDefaultProfile={handleSaveDefaultProfile}
          onDeleteDefaultProfile={handleDeleteDefaultProfile}
          onSetDefaultsEnabled={handleSetDefaultsEnabled}
          onSetActiveDefault={handleSetActiveDefault}
          onConnectOpenSshAlias={handleConnectOpenSshAlias}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {syncDialogOpen && (
        <SyncInputDialog
          tabs={tabs}
          activeKey={activeKey}
          enabled={syncEnabled}
          selectedKeys={syncGroup}
          onApply={applySyncSelection}
          onClose={() => setSyncDialogOpen(false)}
        />
      )}

      {snippetDialogOpen && <SnippetDialog onClose={() => setSnippetDialogOpen(false)} onSave={addSnippet} />}

      {secretPrompt && (
        <SecretDialog
          key={secretPrompt.opts.title + (secretPrompt.opts.error ?? "")}
          {...secretPrompt.opts}
          onSubmit={resolveSecret}
          onCancel={cancelSecret}
        />
      )}

      {manualAuth && (
        <ManualAuthDialog
          backend={backend}
          host={manualAuth.host}
          port={manualAuth.port}
          configName={manualAuth.configName}
          initialUsername={manualAuth.initialUsername}
          initialAuthMethod={manualAuth.initialAuthMethod}
          initialKeyPath={manualAuth.initialKeyPath}
          notice={manualAuth.notice}
          error={manualAuth.error}
          busy={manualAuth.busy}
          onSubmit={(creds) => void submitManualAuth(creds)}
          onClose={() => {
            if (!manualAuth.busy) setManualAuth(null);
          }}
        />
      )}

      {hostKeyPrompt && (
        <HostKeyDialog
          info={hostKeyPrompt.info}
          target={hostKeyPrompt.target}
          onTrust={() => resolveHostKey(true)}
          onCancel={() => resolveHostKey(false)}
        />
      )}

      {confirmState && (
        <ConfirmDialog
          title={confirmState.title}
          icon={confirmState.icon}
          danger={confirmState.danger}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={confirmState.onConfirm}
          onCancel={() => setConfirmState(null)}
        />
      )}

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
