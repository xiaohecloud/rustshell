import { useMemo, useState } from "react";
import { Check, Info, Link2, Link2Off, Server, SquareTerminal } from "lucide-react";
import type { SessionTab } from "../types";
import { Modal } from "./Modal";

interface SyncInputDialogProps {
  tabs: SessionTab[];
  activeKey: string | null;
  enabled: boolean;
  selectedKeys: string[];
  onApply: (enabled: boolean, keys: string[]) => void;
  onClose: () => void;
}

export function SyncInputDialog({ tabs, activeKey, enabled, selectedKeys, onApply, onClose }: SyncInputDialogProps) {
  const connectedTabs = useMemo(() => tabs.filter((tab) => tab.status === "connected"), [tabs]);
  const connectedKeySet = useMemo(() => new Set(connectedTabs.map((tab) => tab.key)), [connectedTabs]);
  const [selection, setSelection] = useState<string[]>(() => {
    const prior = selectedKeys.filter((key) => connectedKeySet.has(key));
    return prior.length > 0 ? prior : connectedTabs.map((tab) => tab.key);
  });

  const selectedSet = new Set(selection);
  const selectedConnected = connectedTabs.filter((tab) => selectedSet.has(tab.key));
  const selectedCount = selectedConnected.length;
  const canEnable = selectedCount >= 2 || (enabled && selectedCount >= 1);
  const activeConnected = Boolean(activeKey && connectedKeySet.has(activeKey));
  const activeSelected = Boolean(activeKey && selectedSet.has(activeKey));

  const toggle = (key: string) => {
    setSelection((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };
  const selectAll = () => setSelection(connectedTabs.map((tab) => tab.key));
  const selectNone = () => setSelection([]);

  const apply = () => {
    if (!canEnable) return;
    onApply(true, selection);
    onClose();
  };
  const disable = () => {
    onApply(false, selection);
    onClose();
  };

  return (
    <Modal
      title="同步输入"
      subtitle="让多个会话同时接收相同的键盘输入"
      icon={<Link2 size={19} />}
      size="md"
      dismissable
      onClose={onClose}
      footer={
        <>
          {enabled && (
            <button type="button" className="btn btn-ghost footer-left danger-text" onClick={disable}>
              <Link2Off size={14} /> 关闭同步
            </button>
          )}
          <div className="footer-right">
            <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
            <button type="button" className="btn btn-primary" onClick={apply} disabled={!canEnable}>
              <Link2 size={14} /> {enabled ? "保存并同步" : "启用同步"}
            </button>
          </div>
        </>
      }
    >
      <div className="sync-dialog">
        <div className="conn-note">
          <Info size={15} />
          <span>启用后，在任意一个已勾选的会话中输入（键盘输入、粘贴或快捷命令），其他已勾选的会话会同时收到相同输入；取消勾选或点击“关闭同步”即可停止同步。</span>
        </div>

        {connectedTabs.length === 0 ? (
          <div className="sync-empty">当前没有已连接的会话。请先连接至少 2 个会话，再开启同步输入。</div>
        ) : (
          <>
            <div className="sync-toolbar">
              <span className="sync-selected-count">
                已选 <strong>{selectedCount}</strong> / {connectedTabs.length} 个已连接会话
              </span>
              <div className="sync-toolbar-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={selectAll}>全选</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={selectNone} disabled={selectedCount === 0}>全不选</button>
              </div>
            </div>
            {connectedTabs.length < 2 && (
              <div className="sync-warning">至少需要 2 个已连接的会话才能开启同步输入。</div>
            )}
            <div className="sync-tab-list" role="group" aria-label="参与同步输入的会话">
              {connectedTabs.map((tab) => {
                const checked = selectedSet.has(tab.key);
                const isActive = tab.key === activeKey;
                return (
                  <label key={tab.key} className={"sync-tab-row" + (checked ? " is-checked" : "") + (isActive ? " is-active" : "")}>
                    <input type="checkbox" checked={checked} onChange={() => toggle(tab.key)} />
                    <span className="sync-tab-icon">
                      {tab.kind === "ssh" ? <Server size={15} /> : <SquareTerminal size={15} />}
                    </span>
                    <span className="sync-tab-main">
                      <span className="sync-tab-title">
                        {tab.title}
                        {isActive && <span className="badge badge-accent">当前会话</span>}
                      </span>
                      <span className="sync-tab-sub">
                        {tab.subtitle}{tab.kind === "ssh" ? "" : " · 本地终端"}
                      </span>
                    </span>
                    {checked && <Check size={15} className="sync-tab-check" />}
                  </label>
                );
              })}
            </div>
            {activeConnected && !activeSelected && (
              <div className="sync-hint-warn">当前会话未勾选：在它里面输入不会同步到其他会话。</div>
            )}
            {!canEnable && (
              <div className="sync-hint-warn">
                {enabled ? "至少勾选 2 个已连接会话才能保持同步；若不再需要同步，可点击左下角“关闭同步”。" : "请至少勾选 2 个已连接的会话后启用同步。"}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
