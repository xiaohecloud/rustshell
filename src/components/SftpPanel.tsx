import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowUp,
  Download,
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Home,
  LoaderCircle,
  Pencil,
  RefreshCw,
  ShieldX,
  SquareTerminal,
  Trash,
  Unplug,
  Upload,
  X,
} from "lucide-react";
import type { SessionTab, SftpEntry, SftpListing, SftpTextFile, SftpTransferResult } from "../types";
import type { Backend } from "../lib/backend";
import { asBackendError } from "../lib/backend";
import { extensionOf, fileName, formatBytes, formatDate, joinRemote, parentRemote } from "../lib/utils";
import { ConfirmDialog } from "./ConfirmDialog";
import { PromptDialog } from "./PromptDialog";
import { ServerMonitor } from "./ServerMonitor";

const CodeEditorDialog = lazy(() => import("./CodeEditorDialog").then((module) => ({ default: module.CodeEditorDialog })));

interface SftpPanelProps {
  backend: Backend;
  tab?: SessionTab;
  /** Current directory of the active SSH shell, used by the follow-terminal toggle. */
  currentCwd?: string | null;
  onClose: () => void;
  onNotify: (kind: "success" | "error" | "info", message: string) => void;
}

const FOLLOW_CWD_KEY = "rustshell.sftp.followCwd.v1";

function loadFollowCwd(): boolean {
  try {
    return localStorage.getItem(FOLLOW_CWD_KEY) !== "0";
  } catch {
    return true;
  }
}

interface ConfirmState {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
}

interface PromptState {
  id: number;
  title: string;
  label: string;
  hint?: string;
  initialValue: string;
  placeholder?: string;
  confirmLabel: string;
  selectStem?: boolean;
  icon?: React.ReactNode;
  validate?: (value: string) => string | null;
  onSubmit: (value: string) => Promise<void>;
}

const ARCHIVE_EXT = new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar", "jar", "war"]);
const CODE_EXT = new Set(["js", "mjs", "cjs", "ts", "tsx", "jsx", "json", "html", "htm", "css", "scss", "py", "rs", "go", "java", "kt", "c", "cpp", "h", "sh", "bash", "zsh", "ps1", "bat", "cmd", "yml", "yaml", "xml", "conf", "cfg", "ini", "toml", "sql", "md", "txt", "log", "env", "lock"]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif"]);
// Double-clicking these downloads instead of opening the text editor.
const BINARY_EXT = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "avif",
  "pdf", "zip", "rar", "7z", "gz", "tgz", "bz2", "xz", "tar", "jar", "war", "class",
  "exe", "dll", "so", "dylib", "bin", "o", "a", "lib", "iso", "img",
  "mp3", "mp4", "mkv", "avi", "mov", "wav", "ogg", "flac",
  "woff", "woff2", "ttf", "otf", "eot", "db", "sqlite", "sqlite3",
]);

function entryVisual(entry: SftpEntry) {
  if (entry.isDir) return { Icon: Folder, cls: "is-dir" };
  const ext = extensionOf(entry.name);
  if (ARCHIVE_EXT.has(ext)) return { Icon: FileArchive, cls: "is-archive" };
  if (IMAGE_EXT.has(ext)) return { Icon: FileImage, cls: "is-image" };
  if (CODE_EXT.has(ext)) return { Icon: FileCode, cls: "is-code" };
  if (ext === "json") return { Icon: FileText, cls: "is-code" };
  return { Icon: File, cls: "is-file" };
}

function validateName(value: string): string | null {
  if (value === "." || value === "..") return "名称不能为 . 或 ..";
  if (/[\\/]/.test(value)) return "名称中不能包含斜杠";
  if (value.includes("\0")) return "名称包含非法字符";
  return null;
}

export function SftpPanel({ backend, tab, currentCwd, onClose, onNotify }: SftpPanelProps) {
  const sessionId = tab?.sessionId;
  const eligible = Boolean(tab && tab.kind === "ssh" && tab.status === "connected" && sessionId);

  const [listing, setListing] = useState<SftpListing | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [view, setView] = useState<"files" | "monitor">("files");
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [editorFile, setEditorFile] = useState<SftpTextFile | null>(null);
  const [followCwd, setFollowCwd] = useState<boolean>(loadFollowCwd);

  const requestSeq = useRef(0);
  const listingRef = useRef<SftpListing | null>(null);
  const busyRef = useRef(false);
  const promptSeq = useRef(0);
  const lastRequestedPathRef = useRef<string | null>(null);
  const followCwdRef = useRef(followCwd);
  const currentCwdRef = useRef(currentCwd);
  listingRef.current = listing;
  followCwdRef.current = followCwd;
  currentCwdRef.current = currentCwd;

  useEffect(() => {
    try {
      localStorage.setItem(FOLLOW_CWD_KEY, followCwd ? "1" : "0");
    } catch {
      // Ignore unavailable storage.
    }
  }, [followCwd]);

  const notifyError = useCallback((err: unknown) => {
    onNotify("error", asBackendError(err).message);
  }, [onNotify]);

  const loadPath = useCallback(
    async (target: string, options?: { silentError?: boolean }) => {
      if (!eligible || !sessionId) return;
      lastRequestedPathRef.current = target;
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      try {
        const result = await backend.sftpList(sessionId, target);
        if (seq !== requestSeq.current) return;
        setListing(result);
        setPathInput(result.path);
        setSelectedPath((prev) => (prev && result.entries.some((e) => e.path === prev) ? prev : null));
      } catch (err) {
        if (seq !== requestSeq.current) return;
        const message = asBackendError(err).message;
        if (listingRef.current) {
          if (!options?.silentError) onNotify("error", message);
          setPathInput(listingRef.current.path);
        } else {
          setError(message);
          setListing(null);
        }
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          lastRequestedPathRef.current = null;
        }
      }
    },
    [backend, eligible, onNotify, sessionId],
  );

  useEffect(() => {
    requestSeq.current += 1;
    setListing(null);
    setError(null);
    setSelectedPath(null);
    setPathInput("");
    if (eligible) {
      setLoading(true);
      const initial = followCwdRef.current && currentCwdRef.current?.trim() ? currentCwdRef.current.trim() : ".";
      void loadPath(initial);
    } else {
      setLoading(false);
    }
    return () => {
      requestSeq.current += 1;
    };
  }, [eligible, loadPath]);

  // Follow the active SSH terminal's current directory when the toggle is on.
  useEffect(() => {
    if (!eligible || !sessionId || !followCwd) return;
    const target = currentCwd?.trim();
    if (!target) return;
    if (listingRef.current?.path === target) return;
    if (lastRequestedPathRef.current === target) return;
    void loadPath(target, { silentError: true });
  }, [currentCwd, eligible, followCwd, loadPath, sessionId]);

  const currentPath = listing?.path ?? "";
  const busy = loading || Boolean(busyLabel);

  const runBusy = useCallback(
    async (label: string, task: () => Promise<void>) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusyLabel(label);
      try {
        await task();
      } catch (err) {
        notifyError(err);
      } finally {
        busyRef.current = false;
        setBusyLabel(null);
      }
    },
    [notifyError],
  );

  const goUp = () => {
    if (!listing || listing.path === "/" || busy) return;
    void loadPath(parentRemote(listing.path));
  };

  const refresh = () => {
    if (!eligible || busy || !listingRef.current) {
      if (eligible && !listingRef.current && !busy) void loadPath(".");
      return;
    }
    void loadPath(listingRef.current.path, { silentError: true });
  };

  const openEditor = async (entry: SftpEntry) => {
    if (busy || !sessionId || entry.isDir) return;
    if (BINARY_EXT.has(extensionOf(entry.name))) {
      void downloadEntry(entry);
      return;
    }
    await runBusy("正在打开 " + entry.name + "…", async () => {
      const file = await backend.sftpReadText(sessionId, entry.path);
      setEditorFile(file);
    });
  };

  const openEntry = (entry: SftpEntry) => {
    if (busy) return;
    if (entry.isDir) {
      void loadPath(entry.path);
    } else {
      void openEditor(entry);
    }
  };

  const summarizeTransfers = (results: SftpTransferResult[], verb: string) => {
    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    const totalBytes = ok.reduce((sum, r) => sum + r.bytes, 0);
    if (failed.length === 0) {
      const names = ok.length === 1 ? ok[0].name : ok.length + " 个项目";
      onNotify("success", verb + "完成：" + names + "（" + formatBytes(totalBytes) + "）");
    } else if (ok.length === 0) {
      onNotify("error", verb + "失败：" + (failed[0]?.error || "未知错误"));
    } else {
      onNotify("error", "部分" + verb + "失败：成功 " + ok.length + " 项，失败 " + failed.length + " 项。" + (failed[0]?.error ?? ""));
    }
  };

  const uploadFiles = async () => {
    if (busy || !listing || !sessionId) return;
    try {
      const paths = await backend.pickUploadFiles();
      if (paths.length === 0) return;
      const dest = listing.path;
      await runBusy("正在上传 " + paths.length + " 个文件…", async () => {
        const results = await backend.sftpUpload(sessionId, paths, dest);
        summarizeTransfers(results, "上传");
        await loadPath(dest, { silentError: true });
      });
    } catch (err) {
      notifyError(err);
    }
  };

  const uploadFolder = async () => {
    if (busy || !listing || !sessionId) return;
    try {
      const folder = await backend.pickUploadFolder();
      if (!folder) return;
      const dest = listing.path;
      await runBusy("正在上传文件夹 " + fileName(folder) + "…", async () => {
        const results = await backend.sftpUpload(sessionId, [folder], dest);
        summarizeTransfers(results, "上传");
        await loadPath(dest, { silentError: true });
      });
    } catch (err) {
      notifyError(err);
    }
  };

  const downloadEntry = async (entry: SftpEntry) => {
    if (busy || !sessionId) return;
    try {
      let target: string | null;
      if (entry.isDir) {
        target = await backend.pickDirectory();
      } else {
        target = await backend.pickSavePath(entry.name);
      }
      if (!target) return;
      const label = (entry.isDir ? "正在下载文件夹 " : "正在下载 ") + entry.name + "…";
      await runBusy(label, async () => {
        const bytes = await backend.sftpDownload(sessionId, entry.path, target as string);
        onNotify("success", "已下载 " + entry.name + "（" + formatBytes(bytes) + "）到 " + target);
      });
    } catch (err) {
      notifyError(err);
    }
  };

  const startNewFolder = () => {
    if (!listing || busy) return;
    const parent = listing.path;
    promptSeq.current += 1;
    setPrompt({
      id: promptSeq.current,
      title: "新建文件夹",
      label: "文件夹名称",
      hint: "将在 " + parent + " 下创建",
      initialValue: "",
      placeholder: "例如 releases",
      confirmLabel: "创建",
      icon: <FolderPlus size={18} />,
      validate: validateName,
      onSubmit: async (value) => {
        if (!sessionId) return;
        try {
          await backend.sftpMkdir(sessionId, joinRemote(parent, value));
          setPrompt(null);
          onNotify("success", "已创建文件夹 " + value);
          await loadPath(parent, { silentError: true });
        } catch (err) {
          throw new Error(asBackendError(err).message);
        }
      },
    });
  };

  const startNewFile = () => {
    if (!listing || busy) return;
    const parent = listing.path;
    promptSeq.current += 1;
    setPrompt({
      id: promptSeq.current,
      title: "新建文件",
      label: "文件名称",
      hint: "将在 " + parent + " 下创建一个空文本文件，创建后可双击编辑",
      initialValue: "",
      placeholder: "例如 config.yaml",
      confirmLabel: "创建",
      icon: <File size={18} />,
      validate: validateName,
      onSubmit: async (value) => {
        if (!sessionId) return;
        const target = joinRemote(parent, value);
        try {
          await backend.sftpCreateFile(sessionId, target);
          setPrompt(null);
          onNotify("success", "已创建文件 " + value + "（双击可编辑）");
          await loadPath(parent, { silentError: true });
          setSelectedPath(target);
        } catch (err) {
          throw new Error(asBackendError(err).message);
        }
      },
    });
  };

  const startRename = (entry: SftpEntry) => {
    if (busy) return;
    const parent = parentRemote(entry.path);
    promptSeq.current += 1;
    setPrompt({
      id: promptSeq.current,
      title: entry.isDir ? "重命名文件夹" : "重命名文件",
      label: "新名称",
      initialValue: entry.name,
      confirmLabel: "重命名",
      selectStem: true,
      icon: <Pencil size={18} />,
      validate: (value) => (value === entry.name ? "新名称与原名称相同" : validateName(value)),
      onSubmit: async (value) => {
        if (!sessionId) return;
        try {
          await backend.sftpRename(sessionId, entry.path, joinRemote(parent, value));
          setPrompt(null);
          onNotify("success", "已重命名为 " + value);
          await loadPath(currentPath, { silentError: true });
        } catch (err) {
          throw new Error(asBackendError(err).message);
        }
      },
    });
  };

  const startDelete = (entry: SftpEntry) => {
    if (busy) return;
    const parent = parentRemote(entry.path);
    setConfirm({
      title: entry.isDir ? "删除文件夹" : "删除文件",
      confirmLabel: "删除",
      message: (
        <>
          确定要删除{entry.isDir ? "文件夹" : "文件"} <strong>“{entry.path}”</strong>吗？
          {entry.isDir ? "其中的所有内容都会被递归删除。" : ""}此操作不可恢复。
        </>
      ),
      onConfirm: () => {
        setConfirm(null);
        void runBusy("正在删除 " + entry.name + "…", async () => {
          if (!sessionId) return;
          await backend.sftpDelete(sessionId, entry.path);
          onNotify("success", "已删除 " + entry.name);
          if (selectedPath === entry.path) setSelectedPath(null);
          await loadPath(parent === listingRef.current?.path || parent === "/" ? parent : currentPath, { silentError: true });
        });
      },
    });
  };

  const stats = useMemo(() => {
    const entries = listing?.entries ?? [];
    const dirs = entries.filter((e) => e.isDir).length;
    return { dirs, files: entries.length - dirs, total: entries.length };
  }, [listing]);

  const selectedEntry = listing?.entries.find((e) => e.path === selectedPath) ?? null;

  return (
    <aside className="sftp-panel" aria-label="SFTP 文件管理">
      <header className="sftp-head">
        <div className="sftp-title">
          <span className="sftp-title-icon">{view === "monitor" ? <Activity size={16} /> : <FolderSync size={16} />}</span>
          <div className="sftp-title-text">
            <strong>{view === "monitor" ? "服务器状态" : "SFTP 文件"}</strong>
            {view === "files" && listing?.mode === "exec" && (
              <span className="sftp-mode-badge" title="服务器未启用 SFTP 子系统，已自动通过 SSH 执行 sftp-server 兼容模式连接">
                兼容模式
              </span>
            )}
            {eligible && tab && <span title={tab.subtitle}>{tab.username ? tab.username + "@" : ""}{tab.host}{tab.port && tab.port !== 22 ? ":" + tab.port : ""}</span>}
          </div>
        </div>
        <div className="sftp-head-actions">
          {eligible && view === "files" && (
            <button className="icon-btn icon-btn-sm" onClick={refresh} title="刷新目录" aria-label="刷新目录" disabled={busy && !busyLabel}>
              <RefreshCw size={15} className={loading ? "spin" : ""} />
            </button>
          )}
          <button className="icon-btn icon-btn-sm" onClick={onClose} title="关闭文件面板" aria-label="关闭文件面板">
            <X size={16} />
          </button>
        </div>
      </header>

      {eligible && (
        <div className="sftp-tabs" role="tablist" aria-label="文件与状态">
          <button
            type="button"
            role="tab"
            aria-selected={view === "files"}
            className={"sftp-tab" + (view === "files" ? " is-active" : "")}
            onClick={() => setView("files")}
          >
            <FolderSync size={14} /> 文件
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "monitor"}
            className={"sftp-tab" + (view === "monitor" ? " is-active" : "")}
            onClick={() => setView("monitor")}
          >
            <Activity size={14} /> 状态
          </button>
        </div>
      )}

      {!tab && (
        <div className="sftp-placeholder">
          <div className="sftp-placeholder-icon"><FolderSync size={26} /></div>
          <h3>SFTP 文件管理</h3>
          <p>连接到一个 SSH 会话后，可以在这里浏览远程目录、上传或下载文件与文件夹。</p>
        </div>
      )}

      {tab && tab.kind !== "ssh" && (
        <div className="sftp-placeholder">
          <div className="sftp-placeholder-icon"><SquareTerminal size={26} /></div>
          <h3>本地终端不支持 SFTP</h3>
          <p>当前标签页是本地终端。切换到 SSH 标签页，或新建一个 SSH 会话后再使用文件管理；在本地终端直接输入简单 ssh 命令（如 ssh user@host）会由 RustShell 接管并打开可用的 SSH 会话。</p>
        </div>
      )}

      {tab && tab.kind === "ssh" && tab.status === "closed" && (
        <div className="sftp-placeholder">
          <div className="sftp-placeholder-icon"><Unplug size={26} /></div>
          <h3>会话已断开</h3>
          <p>重新连接该 SSH 会话后，即可继续浏览和管理远程文件。</p>
        </div>
      )}

      {eligible && view === "monitor" && <ServerMonitor backend={backend} tab={tab} />}

      {eligible && view === "files" && (
        <>
          <div className="sftp-pathbar">
            <button className="icon-btn icon-btn-sm" onClick={goUp} disabled={!listing || listing.path === "/" || busy} title="上一级目录" aria-label="上一级目录">
              <ArrowUp size={15} />
            </button>
            <button className="icon-btn icon-btn-sm" onClick={() => void loadPath(".")} disabled={busy} title="回到主目录" aria-label="回到主目录">
              <Home size={15} />
            </button>
            <form
              className="sftp-path-form"
              onSubmit={(event) => {
                event.preventDefault();
                const target = pathInput.trim();
                if (!target || target === listing?.path || busy) {
                  if (listing) setPathInput(listing.path);
                  return;
                }
                void loadPath(target);
              }}
            >
              <input
                className="sftp-path-input"
                value={pathInput}
                placeholder="/home/user"
                spellCheck={false}
                autoCapitalize="off"
                aria-label="远程路径"
                disabled={!listing && loading}
                onChange={(event) => setPathInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && listing) setPathInput(listing.path);
                }}
              />
            </form>
          </div>

          <div className="sftp-toolbar">
            <button className="sftp-tool" onClick={() => void uploadFiles()} disabled={busy || !listing} title="上传一个或多个文件到当前目录">
              <Upload size={14} /> 上传文件
            </button>
            <button className="sftp-tool" onClick={() => void uploadFolder()} disabled={busy || !listing} title="上传整个文件夹到当前目录">
              <FolderInput size={14} /> 上传文件夹
            </button>
            <button className="sftp-tool" onClick={startNewFile} disabled={busy || !listing} title="在当前目录新建空文本文件">
              <File size={14} /> 新建文件
            </button>
            <button className="sftp-tool" onClick={startNewFolder} disabled={busy || !listing} title="在当前目录新建文件夹">
              <FolderPlus size={14} /> 新建文件夹
            </button>
            <label className="sftp-follow" title="打开后，终端里 cd 到其他目录时右侧 SFTP 自动跟随到该目录">
              <input
                type="checkbox"
                role="switch"
                checked={followCwd}
                aria-checked={followCwd}
                aria-label="跟随终端目录"
                onChange={(event) => setFollowCwd(event.target.checked)}
              />
              <span className="sftp-follow-track"><span className="sftp-follow-thumb" /></span>
              <span className="sftp-follow-label">跟随终端目录</span>
            </label>
          </div>

          {(loading || busyLabel) && <div className="sftp-progress"><span /></div>}

          <div className="sftp-list-wrap">
            {busyLabel && (
              <div className="sftp-busy-pill"><LoaderCircle size={13} className="spin" /> {busyLabel}</div>
            )}

            {loading && !listing && (
              <div className="sftp-state">
                <LoaderCircle size={22} className="spin" />
                <p>正在读取远程目录…</p>
              </div>
            )}

            {!loading && error && !listing && (
              <div className="sftp-state sftp-state-error">
                <div className="sftp-state-icon"><ShieldX size={24} /></div>
                <strong>无法读取目录</strong>
                <p>{error}</p>
                <button className="btn btn-secondary btn-sm" onClick={() => void loadPath(".")}>
                  <RefreshCw size={13} /> 重试
                </button>
              </div>
            )}

            {listing && (
              <>
                <div className="sftp-table-head">
                  <span className="col-name">名称</span>
                  <span className="col-size">大小</span>
                  <span className="col-date">修改时间</span>
                </div>
                {listing.entries.length === 0 ? (
                  <div className="sftp-state sftp-state-empty">
                    <div className="sftp-state-icon"><FolderOpen size={26} /></div>
                    <strong>此文件夹为空</strong>
                    <p>点击“上传文件”把本地文件放到这里。</p>
                    <button className="btn btn-secondary btn-sm" onClick={() => void uploadFiles()} disabled={busy}>
                      <Upload size={13} /> 上传文件
                    </button>
                  </div>
                ) : (
                  <div className="sftp-rows" role="listbox" aria-label="远程文件列表">
                    {listing.entries.map((entry) => {
                      const visual = entryVisual(entry);
                      const Icon = visual.Icon;
                      const isSelected = selectedPath === entry.path;
                      return (
                        <div
                          key={entry.path}
                          className={"sftp-row" + (isSelected ? " is-selected" : "")}
                          role="option"
                          aria-selected={isSelected}
                          tabIndex={0}
                          title={entry.name + "\n" + entry.permissions + " · " + (entry.isDir ? "文件夹" : formatBytes(entry.size)) + " · " + formatDate(entry.modified) + (entry.isDir ? "" : "\n双击打开 / 编辑文本")}
                          onClick={() => setSelectedPath(entry.path)}
                          onDoubleClick={(event) => {
                            if ((event.target as HTMLElement).closest("button")) return;
                            openEntry(entry);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              openEntry(entry);
                            }
                          }}
                        >
                          <span className="col-name">
                            <span className={"file-icon " + visual.cls}><Icon size={16} /></span>
                            <span className="file-name">{entry.name}</span>
                          </span>
                          <span className="col-size">{entry.isDir ? "—" : formatBytes(entry.size)}</span>
                          <span className="col-date">{formatDate(entry.modified)}</span>
                          <span className="row-tools">
                            <button className="row-tool" title={entry.isDir ? "下载文件夹" : "下载"} aria-label={"下载 " + entry.name} disabled={busy} onClick={(event) => { event.stopPropagation(); void downloadEntry(entry); }}>
                              <Download size={13} />
                            </button>
                            <button className="row-tool" title="重命名" aria-label={"重命名 " + entry.name} disabled={busy} onClick={(event) => { event.stopPropagation(); startRename(entry); }}>
                              <Pencil size={13} />
                            </button>
                            <button className="row-tool row-tool-danger" title="删除" aria-label={"删除 " + entry.name} disabled={busy} onClick={(event) => { event.stopPropagation(); startDelete(entry); }}>
                              <Trash size={13} />
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          <footer className="sftp-foot">
            {selectedEntry ? (
              <span className="sftp-foot-selected" title={selectedEntry.name}>已选：{selectedEntry.name}</span>
            ) : (
              <span>{stats.dirs} 个文件夹 · {stats.files} 个文件</span>
            )}
            <span className="sftp-foot-hint">双击打开/编辑文本 · 下载请用按钮</span>
          </footer>
        </>
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          icon={<Trash size={18} />}
          danger
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          onConfirm={confirm.onConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}

      {prompt && (
        <PromptDialog
          key={prompt.id}
          title={prompt.title}
          icon={prompt.icon}
          label={prompt.label}
          hint={prompt.hint}
          initialValue={prompt.initialValue}
          placeholder={prompt.placeholder}
          confirmLabel={prompt.confirmLabel}
          selectStem={prompt.selectStem}
          validate={prompt.validate}
          onSubmit={prompt.onSubmit}
          onCancel={() => setPrompt(null)}
        />
      )}

      {editorFile && sessionId && (
        <Suspense fallback={null}>
          <CodeEditorDialog
            key={editorFile.path}
            backend={backend}
            sessionId={sessionId}
            file={editorFile}
            onClose={() => setEditorFile(null)}
            onSaved={() => {
              const current = listingRef.current;
              if (current) void loadPath(current.path, { silentError: true });
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </aside>
  );
}
