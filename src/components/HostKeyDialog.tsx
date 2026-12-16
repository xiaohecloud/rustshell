import { useState } from "react";
import { ShieldCheck, ShieldX, Copy, Check, KeyRound } from "lucide-react";
import type { HostKeyInfo } from "../types";
import { Modal } from "./Modal";

interface HostKeyDialogProps {
  info: HostKeyInfo;
  target: string;
  onTrust: () => void;
  onCancel: () => void;
}

export function HostKeyDialog({ info, target, onTrust, onCancel }: HostKeyDialogProps) {
  const [copied, setCopied] = useState(false);
  const changed = info.status === "changed";

  const copyFingerprint = async () => {
    try {
      await navigator.clipboard.writeText(info.fingerprint);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal
      title={changed ? "警告：主机密钥已更改" : "确认服务器身份"}
      subtitle={target}
      icon={changed ? <ShieldX size={19} /> : <ShieldCheck size={19} />}
      size="sm"
      onClose={onCancel}
      className={changed ? "modal-danger" : ""}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onCancel}>{changed ? "取消连接" : "取消"}</button>
          <button className={"btn " + (changed ? "btn-danger-solid" : "btn-primary")} onClick={onTrust}>
            {changed ? "仍然信任新密钥" : "信任并继续连接"}
          </button>
        </>
      }
    >
      <div className="hostkey-body">
        {changed ? (
          <div className="callout callout-danger">
            <ShieldX size={17} />
            <div>
              <strong>主机密钥与之前保存的不一致</strong>
              <p>这可能是因为服务器重装或更换了密钥，也可能是有人正在实施中间人攻击。请先向服务器管理员核实新指纹，确认变更原因后再继续。</p>
            </div>
          </div>
        ) : (
          <div className="callout callout-info">
            <ShieldCheck size={17} />
            <div>
              <strong>首次连接到这台服务器</strong>
              <p>RustShell 还不会自动信任陌生主机。请核对下面的指纹与服务器管理员提供的是否一致，信任后会保存到本机 known_hosts 中。</p>
            </div>
          </div>
        )}

        <div className="fingerprint-card">
          <div className="fingerprint-head">
            <span className="fingerprint-label"><KeyRound size={13} /> {info.keyType}</span>
            <span className="badge badge-muted">{info.host}:{info.port}</span>
          </div>
          <div className="fingerprint-row">
            <code className="fingerprint-value">{info.fingerprint}</code>
            <button className="icon-btn icon-btn-sm" onClick={() => void copyFingerprint()} title="复制指纹">
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
          <div className="fingerprint-caption">SHA-256 指纹</div>
        </div>

        {changed && info.knownFingerprint && (
          <div className="fingerprint-old">
            <span>此前保存的指纹</span>
            <code>{info.knownFingerprint}</code>
          </div>
        )}
      </div>
    </Modal>
  );
}
