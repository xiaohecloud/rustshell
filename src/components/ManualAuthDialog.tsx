import { useRef, useState } from "react";
import { Eye, EyeOff, FolderOpen, Info, KeyRound, Lock } from "lucide-react";
import type { AuthMethod } from "../types";
import type { Backend } from "../lib/backend";
import { asBackendError } from "../lib/backend";
import { Modal } from "./Modal";

export interface ManualAuthCredentials {
  username: string;
  authMethod: AuthMethod;
  password?: string;
  passphrase?: string;
  privateKeyPath?: string | null;
}

interface ManualAuthDialogProps {
  backend: Backend;
  host: string;
  port: number;
  configName: string;
  initialUsername: string;
  initialAuthMethod?: AuthMethod;
  initialKeyPath?: string | null;
  notice?: string;
  error?: string | null;
  busy?: boolean;
  onSubmit: (credentials: ManualAuthCredentials) => void;
  onClose: () => void;
}

export function ManualAuthDialog({
  backend,
  host,
  port,
  configName,
  initialUsername,
  initialAuthMethod = "password",
  initialKeyPath,
  notice,
  error,
  busy = false,
  onSubmit,
  onClose,
}: ManualAuthDialogProps) {
  const [authMethod, setAuthMethod] = useState<AuthMethod>(initialAuthMethod === "key" ? "key" : "password");
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [keyPath, setKeyPath] = useState(initialKeyPath ?? "");
  const [passphrase, setPassphrase] = useState("");
  const [visible, setVisible] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const userRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const passphraseRef = useRef<HTMLInputElement>(null);

  const submit = () => {
    if (busy) return;
    if (!username.trim()) {
      setLocalError("请输入用户名");
      userRef.current?.focus();
      return;
    }
    if (authMethod === "password") {
      if (!password) {
        setLocalError("请输入密码");
        passwordRef.current?.focus();
        return;
      }
      setLocalError(null);
      onSubmit({ username: username.trim(), authMethod: "password", password });
      return;
    }
    if (!keyPath.trim()) {
      setLocalError("请选择私钥文件");
      keyRef.current?.focus();
      return;
    }
    setLocalError(null);
    onSubmit({
      username: username.trim(),
      authMethod: "key",
      privateKeyPath: keyPath.trim(),
      passphrase: passphrase ? passphrase : undefined,
    });
  };

  const browseKey = async () => {
    try {
      const selected = await backend.pickPrivateKey();
      if (selected) {
        setKeyPath(selected);
        setLocalError(null);
      }
    } catch (err) {
      setLocalError(asBackendError(err).message);
    }
  };

  const shownError = localError ?? error ?? null;
  const target = host + (port !== 22 ? ":" + port : "");

  return (
    <Modal
      title="手动认证"
      subtitle={(configName ? "配置“" + configName + "” · " : "") + target}
      icon={<Lock size={19} />}
      size="sm"
      dismissable={!busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? "正在验证…" : "连接"}
          </button>
        </>
      }
    >
      <div className="secret-body">
        {notice && (
          <div className="conn-note">
            <Info size={15} />
            <span>{notice}</span>
          </div>
        )}
        {shownError && (
          <div className="form-error-banner" role="alert">
            {shownError}
          </div>
        )}
        <div className="field">
          <label className="field-label" htmlFor="manual-auth-user">用户名<span className="req">*</span></label>
          <input
            id="manual-auth-user"
            ref={userRef}
            className="input"
            value={username}
            autoFocus
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            placeholder="例如 root"
            onChange={(event) => {
              setUsername(event.target.value);
              setLocalError(null);
            }}
          />
        </div>
        <div className="field">
          <span className="field-label">认证方式</span>
          <div className="segmented auth-segmented" role="group" aria-label="手动认证方式">
            <button
              type="button"
              className={authMethod === "password" ? "is-active" : ""}
              onClick={() => {
                setAuthMethod("password");
                setLocalError(null);
              }}
            >
              <Lock size={13} /> 密码
            </button>
            <button
              type="button"
              className={authMethod === "key" ? "is-active" : ""}
              onClick={() => {
                setAuthMethod("key");
                setLocalError(null);
              }}
            >
              <KeyRound size={13} /> 公钥
            </button>
          </div>
        </div>
        {authMethod === "password" ? (
          <div className="field">
            <label className="field-label" htmlFor="manual-auth-pass">密码<span className="req">*</span></label>
            <div className="input-wrap">
              <input
                id="manual-auth-pass"
                ref={passwordRef}
                className="input"
                type={visible ? "text" : "password"}
                value={password}
                autoComplete="off"
                placeholder="输入登录密码"
                onChange={(event) => {
                  setPassword(event.target.value);
                  setLocalError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
              <button
                type="button"
                className="input-action"
                onClick={() => setVisible((v) => !v)}
                title={visible ? "隐藏密码" : "显示密码"}
                tabIndex={-1}
              >
                {visible ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="field">
              <label className="field-label" htmlFor="manual-auth-key">私钥文件<span className="req">*</span></label>
              <div className="input-with-button">
                <input
                  id="manual-auth-key"
                  ref={keyRef}
                  className="input mono-input"
                  value={keyPath}
                  placeholder="例如 C:/Users/you/.ssh/id_ed25519"
                  spellCheck={false}
                  onChange={(event) => {
                    setKeyPath(event.target.value);
                    setLocalError(null);
                  }}
                />
                <button type="button" className="btn btn-secondary" onClick={() => void browseKey()}>
                  <FolderOpen size={15} /> 浏览…
                </button>
              </div>
              <div className="field-hint">支持 OpenSSH、PEM、PKCS#8 以及 PuTTY (.ppk) 格式的私钥。</div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="manual-auth-passphrase">私钥口令</label>
              <div className="input-wrap">
                <input
                  id="manual-auth-passphrase"
                  ref={passphraseRef}
                  className="input"
                  type={showPassphrase ? "text" : "password"}
                  value={passphrase}
                  autoComplete="off"
                  placeholder="私钥未加密时留空"
                  onChange={(event) => {
                    setPassphrase(event.target.value);
                    setLocalError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      submit();
                    }
                  }}
                />
                <button
                  type="button"
                  className="input-action"
                  onClick={() => setShowPassphrase((v) => !v)}
                  title={showPassphrase ? "隐藏口令" : "显示口令"}
                  tabIndex={-1}
                >
                  {showPassphrase ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <div className="field-hint">如果私钥已加密且口令留空，连接会提示需要口令，可直接补填后重试。</div>
            </div>
          </>
        )}
        <div className="field-hint">仅本次连接，不会保存用户名、密码、私钥口令或创建已保存会话。连接成功后使用该身份打开终端。</div>
      </div>
    </Modal>
  );
}
