import { Plus, X, Zap } from "lucide-react";
import type { SessionTab, Snippet } from "../types";

interface SnippetsBarProps {
  snippets: Snippet[];
  activeTab?: SessionTab;
  onSend: (snippet: Snippet) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
}

export function SnippetsBar({ snippets, activeTab, onSend, onAdd, onDelete }: SnippetsBarProps) {
  const ready = Boolean(activeTab && activeTab.status === "connected");
  return (
    <div className="snippets-bar">
      <div className="snippets-label" title="点击命令或按 Ctrl+F1、Ctrl+F2… 插入到当前终端（不自动回车，可补参数后按 Enter 执行）">
        <Zap size={13} /> 快捷命令
      </div>
      <div className="snippets-list">
        {snippets.length === 0 && (
          <span className="snippets-empty">暂无快捷命令。添加常用命令后自动绑定 Ctrl+F1、Ctrl+F2… 快捷键，点击即可插入到当前终端{ready ? "" : "（需先连接会话）"}。</span>
        )}
        {snippets.map((snippet, index) => {
          const shortcut = index < 12 ? "Ctrl+F" + (index + 1) : null;
          return (
          <span
            key={snippet.id}
            className="snippet-chip"
            title={snippet.command + (shortcut ? " · 快捷键 " + shortcut : " · 超过 12 个，无键盘快捷键")}
          >
            <button className="snippet-send" onClick={() => onSend(snippet)}>
              {shortcut && <kbd className="snippet-key">{shortcut}</kbd>}
              <span className="snippet-name">{snippet.name}</span>
              <code>{snippet.command}</code>
            </button>
            <button
              className="snippet-delete"
              title="删除快捷命令"
              aria-label={"删除 " + snippet.name}
              onClick={(event) => {
                event.stopPropagation();
                onDelete(snippet.id);
              }}
            >
              <X size={11} />
            </button>
          </span>
          );
        })}
      </div>
      <button className="snippets-add" onClick={onAdd} title="添加快捷命令">
        <Plus size={13} /> 添加
      </button>
    </div>
  );
}
