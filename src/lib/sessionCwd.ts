export interface SessionCwd {
  cwd: string;
  home: string;
  prev?: string;
  windows: boolean;
  allowAliases?: boolean;
  /** Set when cwd was explicitly assigned (e.g. duplicate-session target), so late home resolution must not replace it. */
  pinned?: boolean;
}

export function isWindowsOs(os?: string): boolean {
  return (os ?? "").trim().toLowerCase() === "windows";
}

export function toMsysPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const drive = normalized.match(/^([A-Za-z]):(\/.*)?$/);
  if (drive) return "/" + drive[1].toLowerCase() + (drive[2] ?? "/");
  return normalized;
}

export function createLocalCwdState(homeDir: string, os: string, program?: string): SessionCwd | null {
  if (!homeDir) return null;
  const base = (program ?? "").split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (isWindowsOs(os) && (base === "bash.exe" || base === "bash")) {
    const home = toMsysPath(homeDir);
    return { cwd: home, home, windows: false, allowAliases: false };
  }
  return {
    cwd: homeDir,
    home: homeDir,
    windows: isWindowsOs(os),
    allowAliases: isWindowsOs(os),
  };
}

export function createSshCwdState(username?: string): SessionCwd {
  const user = (username ?? "").trim();
  const guess = user === "root" ? "/root" : user ? "/home/" + user : "/";
  return { cwd: guess, home: guess, windows: false, allowAliases: false };
}

export function applyRemoteHome(state: SessionCwd, home: string): void {
  const value = home.trim();
  if (!value) return;
  if (!state.pinned && state.cwd === state.home) state.cwd = value;
  state.home = value;
}

function normalizePosix(path: string): string {
  const absolute = path.startsWith("/");
  const parts: string[] = [];
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
      else if (!absolute) parts.push("..");
    } else {
      parts.push(segment);
    }
  }
  const joined = parts.join("/");
  if (absolute) return "/" + joined;
  return joined || ".";
}

function normalizeWindows(path: string): string {
  const drive = path.match(/^([A-Za-z]):[\\/]?(.*)$/);
  if (drive) {
    const parts: string[] = [];
    for (const segment of drive[2].split(/[\\/]+/)) {
      if (!segment || segment === ".") continue;
      if (segment === "..") {
        if (parts.length > 0) parts.pop();
      } else {
        parts.push(segment);
      }
    }
    return drive[1].toUpperCase() + ":\\" + parts.join("\\");
  }
  return path;
}

export function resolveCwdPath(state: SessionCwd, raw: string): string | null {
  let target = raw;
  if (!target) return state.home;
  if (target === "~") return state.home;
  if (target.startsWith("~/") || target.startsWith("~\\")) {
    target = state.home.replace(/[\\/]+$/, "") + target.slice(1);
  }
  if (state.windows) {
    if (/^[A-Za-z]:[\\/]/.test(target) || target.startsWith("\\\\")) return normalizeWindows(target);
    const base = state.cwd.replace(/[\\/]+$/, "");
    return normalizeWindows(base + "\\" + target);
  }
  if (target.startsWith("/")) return normalizePosix(target);
  const base = state.cwd === "/" ? "" : state.cwd;
  return normalizePosix(base + "/" + target);
}

/** Updates state for a completed shell command line (cd / chdir / Set-Location / sl). */
export function applyCwdFromCommand(state: SessionCwd, commandLine: string): boolean {
  const first = commandLine.split(/\s*(?:&&|\|\||;)\s*/)[0]?.trim() ?? "";
  if (!first) return false;
  const match = first.match(/^(cd|Set-Location|sl|chdir)(?:\s+(.*))?$/i);
  if (!match) return false;
  const alias = match[1].toLowerCase();
  if (alias !== "cd" && !state.allowAliases) return false;
  let arg = (match[2] ?? "").trim();
  if (!arg) {
    if (state.home === state.cwd) return false;
    state.prev = state.cwd;
    state.cwd = state.home;
    return true;
  }
  arg = arg.replace(/^\/d\s+/i, "").replace(/^-LiteralPath\s+/i, "").replace(/^--\s+/, "").trim();
  let quoted = false;
  if (arg.length >= 2 && ((arg.startsWith("'") && arg.endsWith("'")) || (arg.startsWith('"') && arg.endsWith('"')))) {
    const quote = arg[0];
    arg = arg.slice(1, -1);
    if (quote === "'") arg = arg.replace(/''/g, "'");
    quoted = true;
  }
  if (!quoted && /\s/.test(arg) && !state.windows) return false;
  if (arg === "-") {
    if (!state.prev) return false;
    const old = state.cwd;
    state.cwd = state.prev;
    state.prev = old;
    return true;
  }
  const next = resolveCwdPath(state, arg);
  if (!next || next === state.cwd) return false;
  state.prev = state.cwd;
  state.cwd = next;
  return true;
}

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

export function buildSshCdCommand(cwd: string): string {
  return "cd -- " + shellQuote(cwd);
}

export function buildLocalCdCommand(program: string | undefined, cwd: string | undefined, os?: string): string | undefined {
  if (!cwd) return undefined;
  const base = (program ?? "").split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (base === "cmd.exe" || base === "cmd") {
    return 'cd /d "' + cwd.replace(/"/g, '""') + '"';
  }
  if (base === "powershell.exe" || base === "pwsh.exe" || base === "pwsh" || base === "powershell") {
    return "Set-Location -LiteralPath '" + cwd.replace(/'/g, "''") + "'";
  }
  if (base === "bash.exe" || base === "bash" || base === "sh" || base === "zsh") {
    if (/^[A-Za-z]:[\\/]/.test(cwd)) {
      return 'cd -- "$(cygpath -u ' + shellQuote(cwd) + ')"';
    }
    return "cd -- " + shellQuote(cwd);
  }
  if (isWindowsOs(os)) {
    return 'cd /d "' + cwd.replace(/"/g, '""') + '"';
  }
  return "cd -- " + shellQuote(cwd);
}

/** Extracts a working-directory hint from a rendered shell prompt line. */
export function parsePromptCwd(line: string): string | null {
  const text = line.replace(/\s+$/, "").trim();
  if (!text) return null;
  // user@host:/path#  |  user@host:~/sub$  |  user@host:~#
  let match = text.match(/^[^\s@]+@[^:\s]+:(\/[^\s]*|~[^\s]*)[#$%]$/);
  if (match) return match[1];
  // [user@host /path]#  |  [user@host ~/sub]$
  match = text.match(/^\[[^\]]*@[^\]]*?\s+([^\s\]]+)\][#$%]$/);
  if (match) return match[1];
  // PowerShell: PS C:\path>   CMD: C:\path>
  match = text.match(/^(?:PS\s+)?([A-Za-z]:\\[^\s>]*?)>$/i);
  if (match) return match[1];
  return null;
}
