import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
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
import { asBackendError, type Backend } from "./backend";

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw asBackendError(err);
  }
}

function firstPath(value: string | string[] | null): string | null {
  if (Array.isArray(value)) return value.length > 0 ? value[0] : null;
  return value ?? null;
}

export const tauriBackend: Backend = {
  isDesktop: true,
  modeLabel: "桌面版",

  getAppInfo() {
    return call<AppInfo>("get_app_info");
  },
  listProfiles() {
    return call<Profile[]>("list_profiles");
  },
  saveProfile(input: ProfileInput) {
    return call<Profile>("save_profile", { input });
  },
  deleteProfile(id: string) {
    return call<void>("delete_profile", { id });
  },
  getSessionDefaults() {
    return call<SessionDefaultsState>("get_session_defaults");
  },
  saveSessionDefaultsProfile(input: SessionDefaultsProfileInput) {
    return call<SessionDefaultsState>("save_session_defaults_profile", { input });
  },
  deleteSessionDefaultsProfile(id: string) {
    return call<SessionDefaultsState>("delete_session_defaults_profile", { id });
  },
  setSessionDefaultsEnabled(enabled: boolean) {
    return call<SessionDefaultsState>("set_session_defaults_enabled", { enabled });
  },
  setActiveSessionDefaults(id: string) {
    return call<SessionDefaultsState>("set_active_session_defaults", { id });
  },
  probeHost(host: string, port: number, proxyJump?: ProxyHop[]) {
    return call<HostKeyInfo>("probe_host", { host, port, proxyJump: proxyJump ?? [] });
  },
  takeLocalSshRequests() {
    return call<LocalSshRequest[]>("take_local_ssh_requests");
  },
  getSshHomeDir(sessionId: string) {
    return call<string>("get_ssh_home_dir", { sessionId });
  },
  getSshConfigInfo() {
    return call<SshConfigInfo>("get_ssh_config_info");
  },
  resolveSshTarget(host: string, username?: string, port?: number) {
    return call<OpenSshTarget>("resolve_ssh_target", { host, username: username ?? null, port: port ?? null });
  },
  connectSession(req: ConnectRequest) {
    return call<ConnectResponse>("connect_session", { req });
  },
  startSession(sessionId: string) {
    return call<void>("start_session", { sessionId });
  },
  sendInput(sessionId: string, data: string) {
    return call<void>("send_input", { sessionId, data });
  },
  resizeSession(sessionId: string, cols: number, rows: number) {
    return call<void>("resize_session", { sessionId, cols, rows });
  },
  closeSession(sessionId: string) {
    return call<void>("close_session", { sessionId });
  },
  async onTerminalData(handler: (event: TerminalDataEvent) => void): Promise<UnlistenFn> {
    return listen<TerminalDataEvent>("terminal-data", (event) => handler(event.payload));
  },
  async onTerminalExit(handler: (event: TerminalExitEvent) => void): Promise<UnlistenFn> {
    return listen<TerminalExitEvent>("terminal-exit", (event) => handler(event.payload));
  },
  sftpList(sessionId: string, path: string) {
    return call<SftpListing>("sftp_list", { sessionId, path });
  },
  sftpMkdir(sessionId: string, path: string) {
    return call<void>("sftp_mkdir", { sessionId, path });
  },
  sftpCreateFile(sessionId: string, path: string) {
    return call<void>("sftp_create_file", { sessionId, path });
  },
  sftpRename(sessionId: string, oldPath: string, newPath: string) {
    return call<void>("sftp_rename", { sessionId, oldPath, newPath });
  },
  sftpDelete(sessionId: string, path: string) {
    return call<void>("sftp_delete", { sessionId, path });
  },
  sftpUpload(sessionId: string, localPaths: string[], remoteDir: string) {
    return call<SftpTransferResult[]>("sftp_upload", { sessionId, localPaths, remoteDir });
  },
  sftpDownload(sessionId: string, remotePath: string, localPath: string) {
    return call<number>("sftp_download", { sessionId, remotePath, localPath });
  },
  sftpReadText(sessionId: string, path: string) {
    return call<SftpTextFile>("sftp_read_text", { sessionId, path });
  },
  sftpWriteText(sessionId: string, path: string, content: string, encoding: string) {
    return call<SftpWriteResult>("sftp_write_text", { sessionId, path, content, encoding });
  },
  monitorSnapshot(sessionId: string) {
    return call<MonitorSnapshot>("monitor_snapshot", { sessionId });
  },
  async pickPrivateKey() {
    try {
      const result = await open({ title: "选择私钥文件", multiple: false, directory: false });
      return firstPath(result as string | string[] | null);
    } catch (err) {
      throw asBackendError(err);
    }
  },
  async pickUploadFiles() {
    try {
      const result = await open({ title: "选择要上传的文件", multiple: true, directory: false });
      if (Array.isArray(result)) return result;
      return result ? [result] : [];
    } catch (err) {
      throw asBackendError(err);
    }
  },
  async pickUploadFolder() {
    try {
      const result = await open({ title: "选择要上传的文件夹", multiple: false, directory: true });
      return firstPath(result as string | string[] | null);
    } catch (err) {
      throw asBackendError(err);
    }
  },
  async pickSavePath(defaultName: string) {
    try {
      const result = await save({ title: "保存到本地", defaultPath: defaultName });
      return result ?? null;
    } catch (err) {
      throw asBackendError(err);
    }
  },
  async pickDirectory() {
    try {
      const result = await open({ title: "选择保存位置", multiple: false, directory: true });
      return firstPath(result as string | string[] | null);
    } catch (err) {
      throw asBackendError(err);
    }
  },
  async readClipboard() {
    try {
      return await readText();
    } catch {
      return "";
    }
  },
  async writeClipboard(text: string) {
    try {
      await writeText(text);
    } catch {
      // Clipboard can be unavailable when the window is not focused; ignore silently.
    }
  },
  async openExternal(url: string) {
    try {
      await openUrl(url);
    } catch (err) {
      throw asBackendError(err);
    }
  },
};
