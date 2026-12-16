import { useState, type FormEvent } from "react";
import { FolderSync, PanelLeft, Plus, Settings, Zap, PlugZap, ArrowRight } from "lucide-react";
import { BrandMark } from "./Logo";
import { parseQuickTarget, type QuickTarget } from "../lib/utils";

interface TopBarProps {
  isPreview: boolean;
  sidebarOpen: boolean;
  sftpOpen: boolean;
  snippetsOpen: boolean;
  connectingLabel: string | null;
  activeIsSsh: boolean;
  quickPlaceholder: string;
  quickDirect: boolean;
  onToggleSidebar: () => void;
  onToggleSftp: () => void;
  onToggleSnippets: () => void;
  onOpenSettings: () => void;
  onNewSession: () => void;
  onQuickConnect: (target: QuickTarget) => void;
  onInvalidQuick: (message: string) => void;
}

export function TopBar({
  isPreview,
  sidebarOpen,
  sftpOpen,
  snippetsOpen,
  connectingLabel,
  activeIsSsh,
  quickPlaceholder,
  quickDirect,
  onToggleSidebar,
  onToggleSftp,
  onToggleSnippets,
  onOpenSettings,
  onNewSession,
  onQuickConnect,
  onInvalidQuick,
}: TopBarProps) {
  const [quick, setQuick] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = quick.trim();
    if (!value) {
      onNewSession();
      return;
    }
    const parsed = parseQuickTarget(value);
    if (!parsed) {
      onInvalidQuick("无法解析地址。示例：deploy@192.168.1.10:22 或 user@example.com");
      return;
    }
    onQuickConnect(parsed);
    setQuick("");
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className={"icon-btn topbar-sidebar-toggle" + (sidebarOpen ? " is-active" : "")} onClick={onToggleSidebar} title={sidebarOpen ? "隐藏会话面板" : "显示会话面板"} aria-label="切换会话面板">
          <PanelLeft size={18} />
        </button>
        <BrandMark />
        {isPreview && <span className="preview-badge" title="当前在浏览器中运行，后端为演示数据；桌面版使用真实 Rust SSH / PTY 后端">浏览器预览</span>}
      </div>

      <form className="quick-connect" onSubmit={submit} role="search">
        <PlugZap size={15} className="quick-icon" />
        <input
          className="quick-input"
          value={quick}
          placeholder={quickPlaceholder}
          aria-label="快速连接"
          title={quickDirect ? "输入主机或 user@host[:port]，回车直接使用默认会话属性连接（不保存会话）" : "输入 user@host[:port] 打开连接对话框"}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onChange={(event) => setQuick(event.target.value)}
        />
        {quick && (
          <button type="button" className="quick-clear" onClick={() => setQuick("")} title="清空" tabIndex={-1}>
            ×
          </button>
        )}
        <button type="submit" className="quick-submit" title={quickDirect ? "使用默认会话属性直接连接（不保存会话）" : "解析地址并打开连接对话框"}>
          {quickDirect ? "直连" : "连接"} <ArrowRight size={13} />
        </button>
      </form>

      <div className="topbar-actions">
        {connectingLabel && (
          <div className="connecting-pill" title={connectingLabel}>
            <span className="spinner-dot" /> <span>正在连接</span>
          </div>
        )}
        <button className="btn btn-sm topbar-new" onClick={onNewSession} title="新建会话 (Ctrl+Shift+T)" aria-label="新建会话">
          <Plus size={15} strokeWidth={2.4} />
          <span>新建会话</span>
        </button>
        <span className="topbar-sep" />
        <button
          className={"topbar-tool" + (sftpOpen ? " is-active" : "")}
          onClick={onToggleSftp}
          title={activeIsSsh ? "文件与服务器状态" : "文件与服务器状态（切换到 SSH 会话后可用）"}
          aria-label="文件"
        >
          <FolderSync size={16} />
          <span>文件</span>
        </button>
        <button className={"topbar-tool" + (snippetsOpen ? " is-active" : "")} onClick={onToggleSnippets} title="快捷命令栏" aria-label="快捷命令">
          <Zap size={16} />
          <span>快捷命令</span>
        </button>
        <button className="topbar-tool" onClick={onOpenSettings} title="设置 (Ctrl+,)" aria-label="设置">
          <Settings size={16} />
          <span>设置</span>
        </button>
      </div>
    </header>
  );
}
