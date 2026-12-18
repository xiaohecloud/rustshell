import type {
  AppInfo,
  ConnectRequest,
  ConnectResponse,
  HostKeyInfo,
  Profile,
  ProfileInput,
  LocalSshRequest,
  MonitorSnapshot,
  OpenSshTarget,
  ProxyHop,
  SessionDefaultsProfileInput,
  SessionDefaultsState,
  SftpListing,
  SftpTextFile,
  SftpWriteResult,
  SshConfigInfo,
  SftpTransferResult,
  TerminalDataEvent,
  TerminalExitEvent,
} from "../types";

export class BackendError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "BackendError";
    this.code = code;
  }
}

export function asBackendError(err: unknown): BackendError {
  if (err instanceof BackendError) return err;
  if (typeof err === "string") {
    try {
      const parsed = JSON.parse(err) as unknown;
      const fromJson = asBackendError(parsed);
      if (fromJson.code !== "ERROR" || fromJson.message !== err) return fromJson;
    } catch {
      // not JSON
    }
    return new BackendError("ERROR", err);
  }
  if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    if (typeof e.code === "string" && typeof e.message === "string") {
      return new BackendError(e.code, e.message);
    }
    if (typeof e.message === "string") {
      return new BackendError("ERROR", e.message);
    }
  }
  return new BackendError("ERROR", "发生未知错误");
}

export interface Backend {
  readonly isDesktop: boolean;
  readonly modeLabel: string;

  getAppInfo(): Promise<AppInfo>;
  listProfiles(): Promise<Profile[]>;
  saveProfile(input: ProfileInput): Promise<Profile>;
  deleteProfile(id: string): Promise<void>;
  getSessionDefaults(): Promise<SessionDefaultsState>;
  saveSessionDefaultsProfile(input: SessionDefaultsProfileInput): Promise<SessionDefaultsState>;
  deleteSessionDefaultsProfile(id: string): Promise<SessionDefaultsState>;
  setSessionDefaultsEnabled(enabled: boolean): Promise<SessionDefaultsState>;
  setActiveSessionDefaults(id: string): Promise<SessionDefaultsState>;

  probeHost(host: string, port: number, proxyJump?: ProxyHop[]): Promise<HostKeyInfo>;
  takeLocalSshRequests(): Promise<LocalSshRequest[]>;
  getSshHomeDir(sessionId: string): Promise<string>;
  getSshConfigInfo(): Promise<SshConfigInfo>;
  resolveSshTarget(host: string, username?: string, port?: number): Promise<OpenSshTarget>;
  connectSession(req: ConnectRequest): Promise<ConnectResponse>;
  startSession(sessionId: string): Promise<void>;
  sendInput(sessionId: string, data: string): Promise<void>;
  resizeSession(sessionId: string, cols: number, rows: number): Promise<void>;
  closeSession(sessionId: string): Promise<void>;
  onTerminalData(handler: (event: TerminalDataEvent) => void): Promise<() => void>;
  onTerminalExit(handler: (event: TerminalExitEvent) => void): Promise<() => void>;

  sftpList(sessionId: string, path: string): Promise<SftpListing>;
  sftpMkdir(sessionId: string, path: string): Promise<void>;
  sftpCreateFile(sessionId: string, path: string): Promise<void>;
  sftpRename(sessionId: string, oldPath: string, newPath: string): Promise<void>;
  sftpDelete(sessionId: string, path: string): Promise<void>;
  sftpUpload(sessionId: string, localPaths: string[], remoteDir: string): Promise<SftpTransferResult[]>;
  sftpDownload(sessionId: string, remotePath: string, localPath: string): Promise<number>;
  sftpReadText(sessionId: string, path: string): Promise<SftpTextFile>;
  sftpWriteText(sessionId: string, path: string, content: string, encoding: string): Promise<SftpWriteResult>;
  monitorSnapshot(sessionId: string): Promise<MonitorSnapshot>;

  pickPrivateKey(): Promise<string | null>;
  pickUploadFiles(): Promise<string[]>;
  pickUploadFolder(): Promise<string | null>;
  pickSavePath(defaultName: string): Promise<string | null>;
  pickDirectory(): Promise<string | null>;

  readClipboard(): Promise<string>;
  writeClipboard(text: string): Promise<void>;
  openExternal(url: string): Promise<void>;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);
}

export async function getBackend(): Promise<Backend> {
  if (isTauriRuntime()) {
    const mod = await import("./tauriBackend");
    return mod.tauriBackend;
  }
  const mod = await import("./mockBackend");
  return mod.mockBackend;
}
