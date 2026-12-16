import { Circle, Lock, Server, SquareTerminal } from "lucide-react";
import type { AppInfo, SessionTab } from "../types";

interface StatusBarProps {
  activeTab?: SessionTab;
  info: AppInfo | null;
  isPreview: boolean;
  tabCount: number;
}

export function StatusBar({ activeTab, info, isPreview, tabCount }: StatusBarProps) {
  let statusClass = "is-idle";
  let statusText = "就绪";
  let target = "未打开会话";
  if (activeTab) {
    if (activeTab.status === "closed") {
      statusClass = "is-closed";
      statusText = "已断开";
    } else {
      statusClass = activeTab.kind === "ssh" ? "is-ssh" : "is-local";
      statusText = activeTab.kind === "ssh" ? "SSH 已连接" : "本地终端";
    }
    target = activeTab.kind === "ssh" ? activeTab.subtitle : activeTab.subtitle || activeTab.title;
  }

  return (
    <footer className="statusbar">
      <div className="status-left">
        <span className={"status-dot " + statusClass} />
        <span className="status-text">{statusText}</span>
        {activeTab && (
          <>
            <span className="status-divider" />
            <span className="status-target">
              {activeTab.kind === "ssh" ? <Server size={12} /> : <SquareTerminal size={12} />}
              <span>{target}</span>
            </span>
          </>
        )}
        {!activeTab && tabCount > 0 && <span className="status-muted">（未选择标签）</span>}
      </div>
      <div className="status-right">
        {isPreview && (
          <>
            <span className="status-item status-preview" title="浏览器预览模式使用模拟数据">
              <Circle size={7} fill="currentColor" /> 演示数据
            </span>
            <span className="status-divider" />
          </>
        )}
        <span className="status-item" title="凭据使用 AES-256-GCM 本机加密">
          <Lock size={11} /> 本机加密
        </span>
        <span className="status-divider" />
        <span className="status-item" title="终端字符编码">UTF-8</span>
        {activeTab && (
          <>
            <span className="status-divider" />
            <span className="status-item mono" title="终端列数 × 行数">
              {activeTab.cols}×{activeTab.rows}
            </span>
          </>
        )}
        <span className="status-divider" />
        <span className="status-item">{isPreview ? "RustShell 预览" : "RustShell " + (info?.version ?? "")}</span>
      </div>
    </footer>
  );
}
