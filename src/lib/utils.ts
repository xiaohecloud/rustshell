import type { AppInfo, AuthMethod, LocalShell, Profile, SessionDefaults, SessionDefaultsAttempt, SessionDefaultsProfile, SessionDefaultsState, SftpEntry } from "../types";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return (value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1).replace(/\.0$/, "") : value.toFixed(2).replace(/\.?0+$/, "")) + " " + units[unit];
}

function pad2(n: number): string {
  return n < 10 ? "0" + n : String(n);
}

export function formatDate(unixSeconds?: number | null): string {
  if (unixSeconds === null || unixSeconds === undefined) return "—";
  const d = new Date(unixSeconds * 1000);
  if (Number.isNaN(d.getTime())) return "—";
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

export interface QuickTarget {
  username?: string;
  host: string;
  port?: number;
}

function parsePort(value: string): number | null {
  if (!/^\d{1,5}$/.test(value)) return null;
  const n = Number(value);
  return n >= 1 && n <= 65535 ? n : null;
}

/** Parses quick-connect targets: user@host, user@host:port, host:port, [ipv6]:port, ssh://user@host:port */
export function parseQuickTarget(raw: string): QuickTarget | null {
  let s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  s = s.replace(/^ssh:\/\//i, "").replace(/\/+$/, "");
  if (!s) return null;

  let username: string | undefined;
  const at = s.lastIndexOf("@");
  if (at >= 0) {
    username = s.slice(0, at);
    s = s.slice(at + 1);
    if (!username || username.includes("@") || username.includes("/")) return null;
  }
  if (!s) return null;

  let host: string;
  let port: number | undefined;
  if (s.startsWith("[")) {
    const end = s.indexOf("]");
    if (end < 0) return null;
    host = s.slice(1, end);
    const rest = s.slice(end + 1);
    if (rest) {
      if (!rest.startsWith(":")) return null;
      const parsed = parsePort(rest.slice(1));
      if (parsed === null) return null;
      port = parsed;
    }
    if (!host) return null;
  } else {
    const colons = (s.match(/:/g) ?? []).length;
    if (colons === 0) {
      host = s;
    } else if (colons === 1) {
      const i = s.indexOf(":");
      host = s.slice(0, i);
      const parsed = parsePort(s.slice(i + 1));
      if (parsed === null) return null;
      port = parsed;
    } else {
      // Bare IPv6 address without a port.
      host = s;
    }
  }
  if (!host || host.includes("/") || host.includes("\\")) return null;
  return { username, host, ...(port ? { port } : {}) };
}

export function shellLabel(info: AppInfo | null, shellId?: string | null): string {
  if (!shellId) return "本地终端";
  const found = info?.localShells.find((s) => s.id === shellId);
  if (found) return found.label;
  return shellId.split(/[\\/]/).pop() || "本地终端";
}

export function shellById(info: AppInfo | null, shellId?: string | null): LocalShell | undefined {
  if (!info) return undefined;
  if (shellId) {
    const found = info.localShells.find((s) => s.id === shellId);
    if (found) return found;
  }
  return info.localShells[0];
}

export function profileSubtitle(profile: Profile, info: AppInfo | null): string {
  if (profile.kind === "local") return "本地 · " + shellLabel(info, profile.localShell);
  const port = profile.port && profile.port !== 22 ? ":" + profile.port : "";
  return (profile.username ? profile.username + "@" : "") + profile.host + port;
}

export function fileName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function parentRemote(path: string): string {
  let p = path.trim();
  if (!p || p === "/") return "/";
  p = p.replace(/\/+$/, "");
  if (!p) return "/";
  const idx = p.lastIndexOf("/");
  if (idx <= 0) return "/";
  return p.slice(0, idx);
}

export function joinRemote(dir: string, name: string): string {
  if (!dir || dir === ".") return name;
  return dir.replace(/\/+$/, "") + "/" + name;
}

export function joinLocal(dir: string, name: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  return dir.replace(/[\\/]+$/, "") + sep + name;
}

export function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function extensionOf(name: string): string {
  const idx = name.lastIndexOf(".");
  if (idx <= 0) return "";
  return name.slice(idx + 1).toLowerCase();
}

export function isTextLike(entry: SftpEntry): boolean {
  return entry.isDir || entry.size < 2 * 1024 * 1024;
}

export function estimateTerminalSize(hasSidebar: boolean, hasSftp: boolean, snippetsOpen: boolean): { cols: number; rows: number } {
  const width = window.innerWidth - (hasSidebar ? 284 : 0) - (hasSftp ? 344 : 0) - 36;
  const height = window.innerHeight - 76 - 42 - (snippetsOpen ? 40 : 0) - 28 - 20;
  return { cols: clamp(Math.floor(width / 8.4), 40, 240), rows: clamp(Math.floor(height / 17), 10, 90) };
}

export function shortenMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor((max - 1) / 2);
  return text.slice(0, half) + "…" + text.slice(text.length - half);
}
export const EMPTY_SESSION_DEFAULTS: SessionDefaults = {
  username: "",
  port: 22,
  authMethod: "password",
  privateKeyPath: null,
  hasPassword: false,
  hasPassphrase: false,
};

export function defaultAuthMethodOf(defaults: SessionDefaults): AuthMethod {
  return defaults.authMethod === "key" ? "key" : "password";
}

export function authMethodLabel(method: AuthMethod | string): string {
  return method === "key" ? "公钥" : "密码";
}

/**
 * True when quick connect can go straight to the SSH handshake using defaults:
 * a username is set and key auth has a key file path. Missing default secrets can
 * still be prompted for on demand.
 */
export function hasUsableSessionDefaults(defaults: SessionDefaults): boolean {
  const username = defaults.username.trim();
  if (!username) return false;
  if (defaultAuthMethodOf(defaults) === "key") {
    return Boolean((defaults.privateKeyPath ?? "").trim());
  }
  return true;
}

/** Mirrors the backend rule: a default password belongs to the attempt's username. */
export function defaultsProvidePassword(defaults: SessionDefaults, username: string, authMethod: AuthMethod): boolean {
  return (
    authMethod === "password" &&
    defaultAuthMethodOf(defaults) === "password" &&
    defaults.hasPassword &&
    defaults.username.trim().length > 0 &&
    defaults.username.trim() === username.trim()
  );
}

/** Mirrors the backend rule: a default passphrase belongs to the attempt's key file. */
export function defaultsProvidePassphrase(defaults: SessionDefaults, authMethod: AuthMethod, privateKeyPath?: string | null): boolean {
  if (authMethod !== "key" || defaultAuthMethodOf(defaults) !== "key" || !defaults.hasPassphrase) return false;
  const defaultPath = (defaults.privateKeyPath ?? "").trim();
  const path = (privateKeyPath ?? "").trim();
  return defaultPath.length > 0 && defaultPath === path;
}

/** Short label such as "配置1：root · 公钥" (or "root · 公钥" without a config name). */
export function sessionDefaultsSummary(defaults: SessionDefaults, profileName?: string | null): string | null {
  if (!hasUsableSessionDefaults(defaults)) return null;
  const label = (profileName ? profileName.trim() + "：" : "") + defaults.username.trim() + " · " + authMethodLabel(defaultAuthMethodOf(defaults));
  return label;
}

export function quickConnectPlaceholder(defaults: SessionDefaults, profileName?: string | null): string {
  const summary = sessionDefaultsSummary(defaults, profileName);
  if (!summary) return "快速连接  user@host[:port]";
  return "快速连接  host 或 user@host[:port]（" + summary + "，回车直连）";
}

/** One-line attempt description like "root · 公钥" or "ops · 密码". */
export function attemptSummary(attempt: Pick<SessionDefaultsAttempt, "username" | "authMethod">): string {
  return attempt.username.trim() + " · " + authMethodLabel(attempt.authMethod);
}

/** Full ordered chain like "root/公钥 → deploy/密码 → ops/密码". */
export function attemptsChain(attempts: Pick<SessionDefaultsAttempt, "username" | "authMethod">[]): string {
  return attempts.map((a) => a.username.trim() + "/" + authMethodLabel(a.authMethod)).join(" → ");
}

export function profileHasStoredPassword(profile: SessionDefaultsProfile): boolean {
  return profile.attempts.some((a) => a.authMethod === "password" && a.hasPassword);
}

export function profileHasStoredPassphrase(profile: SessionDefaultsProfile): boolean {
  return profile.attempts.some((a) => a.authMethod === "key" && a.hasPassphrase);
}

/** Short quick-connect status for a whole configuration, e.g. "配置1：root · 公钥 等 3 种方式". */
export function profileQuickSummary(profile: SessionDefaultsProfile): string {
  const first = profile.attempts[0];
  if (!first) return profile.name.trim();
  const extra = profile.attempts.length > 1 ? " 等 " + profile.attempts.length + " 种方式" : "";
  return profile.name.trim() + "：" + first.username.trim() + " · " + authMethodLabel(first.authMethod) + extra;
}

export function quickConnectPlaceholderForProfile(profile: SessionDefaultsProfile | null | undefined): string {
  if (!profile || profile.attempts.length === 0) return "快速连接  user@host[:port]";
  return "快速连接  host 或 user@host[:port]（" + profileQuickSummary(profile) + "，回车直连）";
}

/** Converts the first attempt of a stored configuration into the prefill shape. */
export function toEffectiveDefaults(profile: SessionDefaultsProfile): SessionDefaults | null {
  const first = profile.attempts[0];
  if (!first) return null;
  return {
    username: first.username,
    port: profile.port || 22,
    authMethod: first.authMethod,
    privateKeyPath: first.privateKeyPath ?? null,
    hasPassword: first.hasPassword,
    hasPassphrase: first.hasPassphrase,
  };
}

/** The selected configuration (regardless of the master switch). */
export function activeDefaultsProfile(state: SessionDefaultsState | null | undefined): SessionDefaultsProfile | null {
  if (!state || state.profiles.length === 0) return null;
  return state.profiles.find((p) => p.id === state.activeId) ?? state.profiles[0];
}

/** Effective first-attempt defaults used for prefilling; null when disabled, empty or no attempt. */
export function effectiveSessionDefaults(state: SessionDefaultsState | null | undefined): SessionDefaults | null {
  if (!state || !state.enabled) return null;
  const profile = activeDefaultsProfile(state);
  return profile ? toEffectiveDefaults(profile) : null;
}
