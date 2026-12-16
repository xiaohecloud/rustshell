import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, FolderOpen, Info, KeyRound, Lock, Plus, SquarePen, Trash } from "lucide-react";
import type {
  AuthMethod,
  SessionDefaultsAttempt,
  SessionDefaultsAttemptInput,
  SessionDefaultsProfile,
  SessionDefaultsProfileInput,
  SessionDefaultsState,
} from "../types";
import type { Backend } from "../lib/backend";
import { asBackendError } from "../lib/backend";
import { Modal } from "./Modal";

interface DefaultProfileEditorProps {
  backend: Backend;
  /** null = add a new configuration; otherwise edit this one. */
  profile: SessionDefaultsProfile | null;
  suggestedName: string;
  initialDeleteConfirm?: boolean;
  onSave: (input: SessionDefaultsProfileInput) => Promise<SessionDefaultsState>;
  onDelete: (id: string) => Promise<SessionDefaultsState>;
  onClose: () => void;
}

interface AttemptDraft {
  key: string;
  id: string | null;
  username: string;
  authMethod: AuthMethod;
  keyPath: string;
  password: string;
  passphrase: string;
  showPassword: boolean;
  showPassphrase: boolean;
  rememberPassword: boolean;
  rememberPassphrase: boolean;
  hasPassword: boolean;
  hasPassphrase: boolean;
}

let draftSeq = 0;
function nextDraftKey(): string {
  draftSeq += 1;
  return "draft-" + draftSeq + "-" + Math.random().toString(36).slice(2, 8);
}

function blankDraft(): AttemptDraft {
  return {
    key: nextDraftKey(),
    id: null,
    username: "",
    authMethod: "password",
    keyPath: "",
    password: "",
    passphrase: "",
    showPassword: false,
    showPassphrase: false,
    rememberPassword: true,
    rememberPassphrase: true,
    hasPassword: false,
    hasPassphrase: false,
  };
}

function draftFromAttempt(attempt: SessionDefaultsAttempt): AttemptDraft {
  return {
    key: attempt.id,
    id: attempt.id,
    username: attempt.username,
    authMethod: attempt.authMethod === "key" ? "key" : "password",
    keyPath: attempt.privateKeyPath ?? "",
    password: "",
    passphrase: "",
    showPassword: false,
    showPassphrase: false,
    rememberPassword: true,
    rememberPassphrase: true,
    hasPassword: attempt.hasPassword,
    hasPassphrase: attempt.hasPassphrase,
  };
}

export function DefaultProfileEditor({
  backend,
  profile,
  suggestedName,
  initialDeleteConfirm = false,
  onSave,
  onDelete,
  onClose,
}: DefaultProfileEditorProps) {
  const isEdit = Boolean(profile);
  const [name, setName] = useState(profile?.name ?? suggestedName);
  const [port, setPort] = useState(String(profile?.port ?? 22));
  const [attempts, setAttempts] = useState<AttemptDraft[]>(() => {
    if (profile && profile.attempts.length > 0) return profile.attempts.map(draftFromAttempt);
    return [blankDraft()];
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(initialDeleteConfirm && Boolean(profile));
  const nameRef = useRef<HTMLInputElement>(null);

  const updateAttempt = (key: string, patch: Partial<AttemptDraft>) => {
    setAttempts((prev) => prev.map((a) => (a.key === key ? { ...a, ...patch } : a)));
    setError(null);
  };

  const addAttempt = () => {
    setAttempts((prev) => [...prev, blankDraft()]);
    setError(null);
  };

  const removeAttempt = (key: string) => {
    setAttempts((prev) => (prev.length <= 1 ? prev : prev.filter((a) => a.key !== key)));
    setError(null);
  };

  const moveAttempt = (key: string, direction: -1 | 1) => {
    setAttempts((prev) => {
      const index = prev.findIndex((a) => a.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= prev.length) return prev;
      const next = prev.slice();
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setError(null);
  };

  const browseKey = async (key: string) => {
    try {
      const selected = await backend.pickPrivateKey();
      if (selected) updateAttempt(key, { keyPath: selected });
    } catch (err) {
      setError(asBackendError(err).message);
    }
  };

  const save = async () => {
    if (busy) return;
    const nameTrim = name.trim();
    if (!nameTrim) {
      setError("请输入配置名称");
      return;
    }
    if (!/^\d+$/.test(port.trim())) {
      setError("端口必须是数字");
      return;
    }
    const portNum = Number(port);
    if (portNum < 1 || portNum > 65535) {
      setError("默认端口必须在 1-65535 之间");
      return;
    }
    if (attempts.length === 0) {
      setError("请至少添加一种认证方式");
      return;
    }
    for (let index = 0; index < attempts.length; index += 1) {
      const attempt = attempts[index];
      const label = "认证方式 " + (index + 1);
      if (!attempt.username.trim()) {
        setError(label + "：请输入用户名");
        return;
      }
      if (attempt.authMethod === "key" && !attempt.keyPath.trim()) {
        setError(label + "：使用公钥认证时请选择默认私钥文件");
        return;
      }
    }
    setBusy("save");
    setError(null);
    try {
      const inputs: SessionDefaultsAttemptInput[] = attempts.map((attempt) => ({
        id: attempt.id,
        username: attempt.username.trim(),
        authMethod: attempt.authMethod,
        privateKeyPath: attempt.authMethod === "key" ? attempt.keyPath.trim() || null : null,
        rememberPassword: attempt.authMethod === "password" && attempt.rememberPassword,
        rememberPassphrase: attempt.authMethod === "key" && attempt.rememberPassphrase,
        password: attempt.authMethod === "password" && attempt.password.length > 0 ? attempt.password : null,
        passphrase: attempt.authMethod === "key" && attempt.passphrase.length > 0 ? attempt.passphrase : null,
      }));
      await onSave({ id: profile?.id ?? null, name: nameTrim, port: portNum, attempts: inputs });
      onClose();
    } catch (err) {
      setError(asBackendError(err).message);
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!profile || busy) return;
    setBusy("delete");
    setError(null);
    try {
      await onDelete(profile.id);
      onClose();
    } catch (err) {
      setError(asBackendError(err).message);
      setBusy(null);
    }
  };

  const title = confirmDelete && profile ? "删除默认配置" : isEdit ? "编辑默认配置" : "添加默认配置";
  const icon = confirmDelete && profile ? <Trash size={19} /> : isEdit ? <SquarePen size={19} /> : <Plus size={19} />;
  const subtitle = confirmDelete && profile
    ? profile.name
    : isEdit
      ? "修改配置名称、端口、认证方式顺序与凭据"
      : "添加一套可复用的默认登录配置；每种认证方式单独填写用户名";

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      icon={icon}
      size="md"
      dismissable={!busy}
      onClose={onClose}
      backdropClassName="modal-backdrop-top"
      className={confirmDelete ? "modal-danger" : ""}
      footer={
        confirmDelete && profile ? (
          <>
            <button className="btn btn-secondary" onClick={() => { setConfirmDelete(false); setError(null); }} disabled={Boolean(busy)}>取消</button>
            <button className="btn btn-danger-solid" onClick={() => void remove()} disabled={Boolean(busy)}>
              {busy === "delete" ? "删除中…" : "确认删除"}
            </button>
          </>
        ) : (
          <>
            {profile && (
              <button
                type="button"
                className="btn btn-ghost footer-left danger-text"
                onClick={() => { setConfirmDelete(true); setError(null); }}
                disabled={Boolean(busy)}
              >
                <Trash size={14} /> 删除配置
              </button>
            )}
            <div className="footer-right">
              <button className="btn btn-secondary" onClick={onClose} disabled={Boolean(busy)}>取消</button>
              <button className="btn btn-primary" onClick={() => void save()} disabled={Boolean(busy)}>
                {busy === "save" ? "保存中…" : "保存配置"}
              </button>
            </div>
          </>
        )
      }
    >
      {confirmDelete && profile ? (
        <div className="confirm-message">
          确定要删除默认配置 <strong>“{profile.name}”</strong> 吗？该配置中所有认证方式和保存的默认密码 / 口令也会一并清除，此操作不可恢复。
        </div>
      ) : (
        <div className="conn-form">
          {error && (
            <div className="form-error-banner" role="alert">
              {error}
            </div>
          )}
          <div className="form-grid">
            <div className="field span-4">
              <label className="field-label" htmlFor="dp-name">配置名称<span className="req">*</span></label>
              <input
                id="dp-name"
                ref={nameRef}
                className="input"
                value={name}
                placeholder="例如：root 多方式 / 生产密码"
                onChange={(e) => { setName(e.target.value); setError(null); }}
              />
            </div>
            <div className="field span-2">
              <label className="field-label" htmlFor="dp-port">默认端口<span className="req">*</span></label>
              <input
                id="dp-port"
                className="input"
                value={port}
                inputMode="numeric"
                placeholder="22"
                onChange={(e) => { setPort(e.target.value.replace(/[^0-9]/g, "").slice(0, 5)); setError(null); }}
              />
            </div>

            <div className="span-6 attempts-head">
              <div className="attempts-head-title">
                <span className="field-label">认证方式（按顺序尝试）</span>
                <span className="defaults-tag">{attempts.length} 种方式</span>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={addAttempt}>
                <Plus size={14} /> 添加认证方式
              </button>
            </div>

            {attempts.map((attempt, index) => (
              <div className="attempt-card span-6" key={attempt.key}>
                <div className="attempt-card-head">
                  <div className="attempt-order">
                    <span className="attempt-index">{index + 1}</span>
                    <span className="attempt-title">认证方式 {index + 1}</span>
                    {index === 0 && <span className="attempt-first-tag">首个尝试</span>}
                  </div>
                  <div className="attempt-card-actions">
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      title="上移"
                      aria-label={"上移认证方式 " + (index + 1)}
                      disabled={index === 0 || Boolean(busy)}
                      onClick={() => moveAttempt(attempt.key, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      title="下移"
                      aria-label={"下移认证方式 " + (index + 1)}
                      disabled={index === attempts.length - 1 || Boolean(busy)}
                      onClick={() => moveAttempt(attempt.key, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm defaults-delete-btn"
                      title={attempts.length <= 1 ? "至少保留一种认证方式" : "删除此认证方式"}
                      aria-label={"删除认证方式 " + (index + 1)}
                      disabled={attempts.length <= 1 || Boolean(busy)}
                      onClick={() => removeAttempt(attempt.key)}
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                </div>
                <div className="form-grid">
                  <div className="field span-3">
                    <label className="field-label" htmlFor={"dp-user-" + attempt.key}>用户名<span className="req">*</span></label>
                    <input
                      id={"dp-user-" + attempt.key}
                      className="input"
                      value={attempt.username}
                      placeholder="例如 root / deploy"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoComplete="off"
                      onChange={(e) => updateAttempt(attempt.key, { username: e.target.value })}
                    />
                  </div>
                  <div className="field span-3">
                    <span className="field-label">认证方式</span>
                    <div className="segmented auth-segmented">
                      <button
                        type="button"
                        className={attempt.authMethod === "password" ? "is-active" : ""}
                        onClick={() => updateAttempt(attempt.key, { authMethod: "password", passphrase: "", showPassphrase: false })}
                      >
                        <Lock size={13} /> 密码
                      </button>
                      <button
                        type="button"
                        className={attempt.authMethod === "key" ? "is-active" : ""}
                        onClick={() => updateAttempt(attempt.key, { authMethod: "key", password: "", showPassword: false })}
                      >
                        <KeyRound size={13} /> 公钥
                      </button>
                    </div>
                  </div>

                  {attempt.authMethod === "password" ? (
                    <>
                      <div className="field span-6">
                        <label className="field-label" htmlFor={"dp-password-" + attempt.key}>密码</label>
                        <div className="input-wrap">
                          <input
                            id={"dp-password-" + attempt.key}
                            className="input"
                            type={attempt.showPassword ? "text" : "password"}
                            value={attempt.password}
                            autoComplete="new-password"
                            placeholder={attempt.hasPassword ? "已保存密码，留空则保持不变" : "输入密码；不保存时试到此方式会询问"}
                            onChange={(e) => updateAttempt(attempt.key, { password: e.target.value })}
                          />
                          <button type="button" className="input-action" onClick={() => updateAttempt(attempt.key, { showPassword: !attempt.showPassword })} title={attempt.showPassword ? "隐藏密码" : "显示密码"} tabIndex={-1}>
                            {attempt.showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                        <div className="field-hint">密码只用于此方式填写的用户名；使用其他用户名（如 user@host 覆盖）时会单独询问。</div>
                      </div>
                      <div className="span-6 attempt-remember">
                        <label className="checkbox">
                          <input type="checkbox" checked={attempt.rememberPassword} onChange={(e) => updateAttempt(attempt.key, { rememberPassword: e.target.checked })} />
                          <span>记住密码（使用 AES-256-GCM 加密保存在本机）</span>
                        </label>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="field span-6">
                        <label className="field-label" htmlFor={"dp-key-" + attempt.key}>私钥文件<span className="req">*</span></label>
                        <div className="input-with-button">
                          <input
                            id={"dp-key-" + attempt.key}
                            className="input mono-input"
                            value={attempt.keyPath}
                            placeholder="例如 C:\\Users\\you\\.ssh\\id_ed25519"
                            spellCheck={false}
                            onChange={(e) => updateAttempt(attempt.key, { keyPath: e.target.value })}
                          />
                          <button type="button" className="btn btn-secondary" onClick={() => void browseKey(attempt.key)}>
                            <FolderOpen size={15} /> 浏览…
                          </button>
                        </div>
                        <div className="field-hint">支持 OpenSSH、PEM、PKCS#8 以及 PuTTY (.ppk) 格式的私钥。</div>
                      </div>
                      <div className="field span-6">
                        <label className="field-label" htmlFor={"dp-passphrase-" + attempt.key}>私钥口令</label>
                        <div className="input-wrap">
                          <input
                            id={"dp-passphrase-" + attempt.key}
                            className="input"
                            type={attempt.showPassphrase ? "text" : "password"}
                            value={attempt.passphrase}
                            autoComplete="new-password"
                            placeholder={attempt.hasPassphrase ? "已保存口令，留空则保持不变" : "私钥未加密时留空"}
                            onChange={(e) => updateAttempt(attempt.key, { passphrase: e.target.value })}
                          />
                          <button type="button" className="input-action" onClick={() => updateAttempt(attempt.key, { showPassphrase: !attempt.showPassphrase })} title={attempt.showPassphrase ? "隐藏口令" : "显示口令"} tabIndex={-1}>
                            {attempt.showPassphrase ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                        <div className="field-hint">口令只属于这个私钥文件，与用户名无关。</div>
                      </div>
                      <div className="span-6 attempt-remember">
                        <label className="checkbox">
                          <input type="checkbox" checked={attempt.rememberPassphrase} onChange={(e) => updateAttempt(attempt.key, { rememberPassphrase: e.target.checked })} />
                          <span>记住口令（使用 AES-256-GCM 加密保存在本机）</span>
                        </label>
                      </div>
                    </>
                  )}
                </div>
              </div>
            ))}

            <button type="button" className="attempts-add span-6" onClick={addAttempt}>
              <Plus size={15} /> 添加认证方式（再添加一种密码或密钥，失败后自动尝试）
            </button>
          </div>

          <div className="conn-note">
            <Info size={15} />
            <span>连接时按上面的顺序逐个尝试：密码错误、密钥被拒或口令错误会自动换下一种；网络连不上不会切换。用这套配置快速直连时不会保存会话。</span>
          </div>
        </div>
      )}
    </Modal>
  );
}
