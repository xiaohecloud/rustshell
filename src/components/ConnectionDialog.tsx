import { useEffect, useMemo, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  FolderOpen,
  Info,
  KeyRound,
  Lock,
  Plus,
  Server,
  SquarePen,
  SquareTerminal,
  PlugZap,
  Trash2,
} from "lucide-react";
import type { AppInfo, AuthMethod, Profile, ProfileInput, SessionDefaults, SessionKind } from "../types";
import type { Backend } from "../lib/backend";
import { asBackendError } from "../lib/backend";
import { defaultAuthMethodOf, defaultsProvidePassphrase, defaultsProvidePassword, profileSubtitle } from "../lib/utils";
import { Modal } from "./Modal";
import { ConfirmDialog } from "./ConfirmDialog";

export interface QuickInitial {
  host?: string;
  port?: number;
  username?: string;
}

interface ConnectionDialogProps {
  backend: Backend;
  info: AppInfo;
  profiles: Profile[];
  initial?: Profile | null;
  quickInitial?: QuickInitial | null;
  defaults: SessionDefaults;
  defaultsLabel?: string | null;
  /** Number of ordered authentication attempts in the active default configuration. */
  defaultsAttemptCount?: number;
  onClose: () => void;
  onSaved: (profile: Profile, connect: boolean) => void;
  onQuickConnect: (input: ProfileInput) => void;
  onDeleted: (profile: Profile) => void;
}

export function ConnectionDialog({ backend, info, profiles, initial, quickInitial, defaults, defaultsLabel, defaultsAttemptCount = 0, onClose, onSaved, onQuickConnect, onDeleted }: ConnectionDialogProps) {
  const isQuick = Boolean(quickInitial) && !initial;
  const isEdit = Boolean(initial);
  const defaultAuth: AuthMethod = defaultAuthMethodOf(defaults);

  const [kind, setKind] = useState<SessionKind>(initial?.kind ?? "ssh");
  const [name, setName] = useState(initial?.name ?? "");
  const [group, setGroup] = useState(initial?.group === "默认分组" ? "" : initial?.group ?? "");
  const [host, setHost] = useState(initial?.host ?? quickInitial?.host ?? "");
  const [port, setPort] = useState(String(initial?.port ?? quickInitial?.port ?? defaults.port ?? 22));
  const [username, setUsername] = useState(initial?.username ?? quickInitial?.username ?? defaults.username);
  const [authMethod, setAuthMethod] = useState<AuthMethod>(
    initial ? (initial.authMethod === "key" ? "key" : "password") : defaultAuth,
  );
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(initial ? initial.rememberPassword : true);
  const [keyPath, setKeyPath] = useState(initial ? initial.privateKeyPath ?? "" : defaults.privateKeyPath ?? "");
  const [passphrase, setPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [initialCommand, setInitialCommand] = useState(initial?.initialCommand ?? "");

  const shellIds = useMemo(() => info.localShells.map((s) => s.id), [info]);
  const initialShell = initial?.localShell ?? info.localShells[0]?.id ?? "";
  const [shellChoice, setShellChoice] = useState(shellIds.includes(initialShell) || !initialShell ? initialShell : "__custom__");
  const [customShell, setCustomShell] = useState(shellIds.includes(initialShell) ? "" : initialShell);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "connect" | "quick" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const hostRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isQuick || isEdit) return;
    nameRef.current?.focus();
  }, [isEdit, isQuick]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    profiles.forEach((p) => {
      if (p.group && p.group !== "默认分组") set.add(p.group);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [profiles]);

  const effectiveName = (): string => {
    const trimmed = name.trim();
    if (trimmed) return trimmed;
    if (isQuick) {
      const h = host.trim();
      const u = username.trim();
      return h ? (u ? u + "@" + h : h) : "";
    }
    return trimmed;
  };

  const validate = (forSave: boolean): string | null => {
    if (kind === "ssh") {
      if (!host.trim()) return "请输入主机地址";
      if (!/^\d+$/.test(port.trim())) return "端口必须是数字";
      const portNum = Number(port);
      if (portNum < 1 || portNum > 65535) return "端口必须在 1-65535 之间";
      if (!username.trim()) return "请输入用户名";
      if (authMethod === "key" && !keyPath.trim()) return "使用密钥认证时请选择私钥文件";
    }
    if (kind === "local") {
      const shell = shellChoice === "__custom__" ? customShell.trim() : shellChoice;
      if (!shell) return shellChoice === "__custom__" ? "请输入自定义 Shell 的可执行文件路径" : "请选择本地 Shell";
    }
    // The name is only required when saving; "仅本次连接" works without one.
    if (forSave && !effectiveName()) return "请输入会话名称";
    return null;
  };

  const buildInput = (): ProfileInput => {
    const portNum = /^\d+$/.test(port.trim()) ? Number(port) : 22;
    const finalName = effectiveName();
    const base: ProfileInput = {
      id: initial?.id ?? null,
      name: finalName,
      kind,
      group: group.trim() || "默认分组",
      host: kind === "ssh" ? host.trim() : "",
      port: kind === "ssh" ? portNum : 22,
      username: kind === "ssh" ? username.trim() : "",
      authMethod: kind === "ssh" ? authMethod : "password",
      privateKeyPath: kind === "ssh" && authMethod === "key" ? keyPath.trim() : null,
      localShell: kind === "local" ? (shellChoice === "__custom__" ? customShell.trim() : shellChoice) : null,
      rememberPassword: kind === "ssh" && remember,
      initialCommand: initialCommand.trim() || null,
      password: kind === "ssh" && authMethod === "password" && password.length > 0 ? password : null,
      passphrase: kind === "ssh" && authMethod === "key" && passphrase.length > 0 ? passphrase : null,
    };
    return base;
  };

  const handleSave = async (connect: boolean) => {
    if (busy) return;
    const problem = validate(true);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(connect ? "connect" : "save");
    setError(null);
    try {
      const saved = await backend.saveProfile(buildInput());
      onSaved(saved, connect);
      onClose();
    } catch (err) {
      setError(asBackendError(err).message);
      setBusy(null);
    }
  };

  const handleQuickConnect = () => {
    if (busy) return;
    const problem = validate(false);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy("quick");
    onQuickConnect(buildInput());
    onClose();
  };

  const browseKey = async () => {
    try {
      const selected = await backend.pickPrivateKey();
      if (selected) {
        setKeyPath(selected);
        setError(null);
      }
    } catch (err) {
      setError(asBackendError(err).message);
    }
  };

  // Defaults only prefill brand-new connections; editing a saved profile keeps its own values.
  const defaultsApplied =
    !isEdit &&
    kind === "ssh" &&
    Boolean(defaults.username.trim() || defaults.privateKeyPath || defaults.hasPassword || defaults.hasPassphrase);
  const usesDefaultPassword = !isEdit && kind === "ssh" && authMethod === "password" && defaultsProvidePassword(defaults, username, "password");
  const usesDefaultPassphrase = !isEdit && kind === "ssh" && authMethod === "key" && defaultsProvidePassphrase(defaults, "key", keyPath);

  const title = isEdit ? "编辑会话" : isQuick ? "快速连接" : "新建会话";
  const icon = isEdit ? <SquarePen size={19} /> : isQuick ? <PlugZap size={19} /> : <Plus size={19} />;
  const subtitle = isQuick ? "输入凭据后直接连接，或保存为会话以便下次使用" : isEdit ? "修改会话属性与登录凭据" : "配置一个新的 SSH 或本地终端会话";

  return (
    <>
      <Modal
        title={title}
        subtitle={subtitle}
        icon={icon}
        size="md"
        dismissable={!busy}
        onClose={onClose}
        footer={
          <>
            {isEdit && initial && (
              <button className="btn btn-ghost footer-left danger-text" onClick={() => setConfirmDelete(true)} disabled={Boolean(busy)}>
                <Trash2 size={14} /> 删除会话
              </button>
            )}
            <div className="footer-right">
              <button className="btn btn-secondary" onClick={onClose} disabled={Boolean(busy)}>取消</button>
              {isQuick ? (
                <>
                  <button className="btn btn-secondary" onClick={() => void handleSave(true)} disabled={Boolean(busy)}>
                    {busy === "connect" ? "保存中…" : "保存并连接"}
                  </button>
                  <button className="btn btn-primary" onClick={handleQuickConnect} disabled={Boolean(busy)}>
                    {busy === "quick" ? "连接中…" : "仅本次连接"}
                  </button>
                </>
              ) : isEdit ? (
                <>
                  <button className="btn btn-secondary" onClick={() => void handleSave(false)} disabled={Boolean(busy)}>
                    {busy === "save" ? "保存中…" : "仅保存"}
                  </button>
                  <button className="btn btn-primary" onClick={() => void handleSave(true)} disabled={Boolean(busy)}>
                    {busy === "connect" ? "保存中…" : "保存并连接"}
                  </button>
                </>
              ) : (
                <>
                  <button className="btn btn-secondary" onClick={() => void handleSave(false)} disabled={Boolean(busy)}>
                    {busy === "save" ? "保存中…" : "仅保存"}
                  </button>
                  <button className="btn btn-secondary" onClick={handleQuickConnect} disabled={Boolean(busy)} title="使用当前填写的主机、默认属性和凭据连接，不保存为会话">
                    {busy === "quick" ? "连接中…" : "仅本次连接"}
                  </button>
                  <button className="btn btn-primary" onClick={() => void handleSave(true)} disabled={Boolean(busy)} title="保存会话配置并立即连接">
                    {busy === "connect" ? "保存中…" : "保存并连接"}
                  </button>
                </>
              )}
            </div>
          </>
        }
      >
        <div className="conn-form">
          {!isQuick && (
            <div className="segmented kind-segmented" role="tablist" aria-label="会话类型">
              <button
                type="button"
                className={kind === "ssh" ? "is-active" : ""}
                onClick={() => {
                  setKind("ssh");
                  setError(null);
                }}
              >
                <Server size={15} /> SSH 会话
              </button>
              <button
                type="button"
                className={kind === "local" ? "is-active" : ""}
                onClick={() => {
                  setKind("local");
                  setError(null);
                }}
              >
                <SquareTerminal size={15} /> 本地终端
              </button>
            </div>
          )}

          {defaultsApplied && (
            <div className="conn-defaults-hint">
              <Info size={15} />
              <span>
                {defaultsLabel ? <>已套用默认配置 <strong>“{defaultsLabel}”</strong>：</> : <>已套用默认会话属性：</>}
                <strong>{defaults.username.trim() || "未设置用户名"}</strong> · {defaultAuth === "key" ? "公钥" : "密码"}。
                {authMethod !== defaultAuth
                  ? " 当前认证方式与默认属性不同，不会使用默认凭据。"
                  : authMethod === "password"
                    ? usesDefaultPassword
                      ? " 密码留空时使用已保存的默认密码。"
                      : " 默认密码仅对默认用户名生效；未保存时会询问密码。"
                    : usesDefaultPassphrase
                      ? " 口令留空时使用已保存的默认口令。"
                      : " 口令留空时若私钥已加密会再询问口令。"}
                {defaultsAttemptCount > 1
                  ? " 该配置共有 " + defaultsAttemptCount + " 种认证方式：保持默认登录信息时，快速连接和“仅本次连接”会按顺序全部尝试；修改用户名、认证方式或填写密码/口令后只使用当前这一种，保存会话也只保存当前这一种。"
                  : ""}
                选择“仅本次连接”不会保存会话。
              </span>
            </div>
          )}

          {error && (
            <div className="form-error-banner" role="alert">
              {error}
            </div>
          )}

          <div className="form-grid">
            <div className="field span-4">
              <label className="field-label" htmlFor="conn-name">会话名称{!isQuick && <span className="req" title="保存会话时必填">*</span>}</label>
              <input
                id="conn-name"
                ref={nameRef}
                className="input"
                value={name}
                placeholder={isQuick ? "可选，保存会话时自动使用 用户名@主机" : "例如：生产环境 Web 服务器"}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
              />
            </div>
            <div className="field span-2">
              <label className="field-label" htmlFor="conn-group">分组</label>
              <input
                id="conn-group"
                className="input"
                list="conn-group-list"
                value={group}
                placeholder="默认分组"
                onChange={(e) => setGroup(e.target.value)}
              />
              <datalist id="conn-group-list">
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>

            {kind === "ssh" && (
              <>
                <div className="field span-4">
                  <label className="field-label" htmlFor="conn-host">主机<span className="req">*</span></label>
                  <input
                    id="conn-host"
                    ref={hostRef}
                    className="input"
                    value={host}
                    placeholder="IP 地址或域名，例如 192.168.1.10 / server.example.com"
                    spellCheck={false}
                    autoCapitalize="off"
                    onChange={(e) => {
                      setHost(e.target.value);
                      setError(null);
                    }}
                  />
                </div>
                <div className="field span-2">
                  <label className="field-label" htmlFor="conn-port">端口<span className="req">*</span></label>
                  <input
                    id="conn-port"
                    className="input"
                    value={port}
                    inputMode="numeric"
                    placeholder="22"
                    onChange={(e) => {
                      setPort(e.target.value.replace(/[^0-9]/g, "").slice(0, 5));
                      setError(null);
                    }}
                  />
                </div>
                <div className="field span-3">
                  <label className="field-label" htmlFor="conn-user">用户名<span className="req">*</span></label>
                  <input
                    id="conn-user"
                    className="input"
                    value={username}
                    placeholder="例如 root / ubuntu / deploy"
                    spellCheck={false}
                    autoCapitalize="off"
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setError(null);
                    }}
                  />
                </div>
                <div className="field span-3">
                  <span className="field-label">认证方式</span>
                  <div className="segmented auth-segmented">
                    <button
                      type="button"
                      className={authMethod === "password" ? "is-active" : ""}
                      onClick={() => {
                        setAuthMethod("password");
                        setError(null);
                      }}
                    >
                      <Lock size={13} /> 密码
                    </button>
                    <button
                      type="button"
                      className={authMethod === "key" ? "is-active" : ""}
                      onClick={() => {
                        setAuthMethod("key");
                        setError(null);
                      }}
                    >
                      <KeyRound size={13} /> 公钥
                    </button>
                  </div>
                </div>

                {authMethod === "password" ? (
                  <>
                    <div className="field span-6">
                      <label className="field-label" htmlFor="conn-password">登录密码</label>
                      <div className="input-wrap">
                        <input
                          id="conn-password"
                          className="input"
                          type={showPassword ? "text" : "password"}
                          value={password}
                          autoComplete="new-password"
                          placeholder={initial?.hasPassword ? "已保存密码，留空则保持不变" : usesDefaultPassword ? "已保存默认密码，留空则使用默认凭据" : "输入登录密码；不保存时将在每次连接时询问"}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setError(null);
                          }}
                        />
                        <button type="button" className="input-action" onClick={() => setShowPassword((v) => !v)} title={showPassword ? "隐藏密码" : "显示密码"} tabIndex={-1}>
                          {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>
                    <div className="span-6">
                      <label className="checkbox">
                        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                        <span>{!isEdit ? "记住密码（仅“保存并连接”时生效；使用 AES-256-GCM 本机加密）" : "记住密码（使用 AES-256-GCM 加密后保存在本机应用数据目录）"}</span>
                      </label>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="field span-6">
                      <label className="field-label" htmlFor="conn-key">私钥文件<span className="req">*</span></label>
                      <div className="input-with-button">
                        <input
                          id="conn-key"
                          className="input mono-input"
                          value={keyPath}
                          placeholder="例如 C:\Users\you\.ssh\id_ed25519"
                          spellCheck={false}
                          onChange={(e) => {
                            setKeyPath(e.target.value);
                            setError(null);
                          }}
                        />
                        <button type="button" className="btn btn-secondary" onClick={() => void browseKey()}>
                          <FolderOpen size={15} /> 浏览…
                        </button>
                      </div>
                      <div className="field-hint">支持 OpenSSH、PEM、PKCS#8 以及 PuTTY (.ppk) 格式的私钥。</div>
                    </div>
                    <div className="field span-6">
                      <label className="field-label" htmlFor="conn-passphrase">私钥口令</label>
                      <div className="input-wrap">
                        <input
                          id="conn-passphrase"
                          className="input"
                          type={showPassphrase ? "text" : "password"}
                          value={passphrase}
                          autoComplete="new-password"
                          placeholder={initial?.hasPassphrase ? "已保存口令，留空则保持不变" : usesDefaultPassphrase ? "已保存默认口令，留空则使用默认凭据" : "私钥未加密时留空"}
                          onChange={(e) => {
                            setPassphrase(e.target.value);
                            setError(null);
                          }}
                        />
                        <button type="button" className="input-action" onClick={() => setShowPassphrase((v) => !v)} title={showPassphrase ? "隐藏口令" : "显示口令"} tabIndex={-1}>
                          {showPassphrase ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>
                    <div className="span-6">
                      <label className="checkbox">
                        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                        <span>{!isEdit ? "记住口令（仅“保存并连接”时生效；使用 AES-256-GCM 本机加密）" : "记住私钥口令（使用 AES-256-GCM 加密后保存在本机应用数据目录）"}</span>
                      </label>
                    </div>
                  </>
                )}
              </>
            )}

            {kind === "local" && (
              <>
                <div className="field span-6">
                  <label className="field-label" htmlFor="conn-shell">本地 Shell<span className="req">*</span></label>
                  <select
                    id="conn-shell"
                    className="select"
                    value={shellChoice}
                    onChange={(e) => {
                      setShellChoice(e.target.value);
                      setError(null);
                    }}
                  >
                    {info.localShells.map((shell) => (
                      <option key={shell.id} value={shell.id}>
                        {shell.label}
                      </option>
                    ))}
                    <option value="__custom__">自定义可执行文件…</option>
                  </select>
                  {shellChoice === "__custom__" ? (
                    <input
                      className="input mono-input"
                      value={customShell}
                      placeholder="输入可执行文件完整路径，例如 C:\Windows\System32\wsl.exe 或 /bin/zsh"
                      spellCheck={false}
                      onChange={(e) => {
                        setCustomShell(e.target.value);
                        setError(null);
                      }}
                    />
                  ) : (
                    <div className="field-hint">{info.localShells.find((s) => s.id === shellChoice)?.description ?? "选择要启动的本地 Shell"}</div>
                  )}
                </div>
              </>
            )}

            <div className="field span-6">
              <label className="field-label" htmlFor="conn-init">启动命令（可选）</label>
              <input
                id="conn-init"
                className="input mono-input"
                value={initialCommand}
                placeholder={kind === "ssh" ? "登录后自动执行，例如：cd /var/www && ls -la" : "启动后自动执行，例如：Get-ChildItem"}
                spellCheck={false}
                onChange={(e) => setInitialCommand(e.target.value)}
              />
            </div>
          </div>

          {!isQuick && !isEdit && (
            <div className="conn-note">
              <Lock size={13} />
              <span>{isEdit ? "会话配置保存在本机应用数据目录；密码等敏感凭据仅在勾选“记住”后加密保存。" : "“仅本次连接”不会保存会话；只有“保存”才会写入会话列表。勾选“记住”的凭据会加密保存到本机。"}</span>
            </div>
          )}
          {isEdit && initial && (
            <div className="conn-edit-meta">
              当前配置：{initial.kind === "ssh" ? profileSubtitle(initial, info) : "本地终端"} · 更新于 {new Date(initial.updatedAt).toLocaleString()}
            </div>
          )}
        </div>
      </Modal>

      {confirmDelete && initial && (
        <ConfirmDialog
          title="删除会话"
          icon={<Trash2 size={18} />}
          danger
          message={
            <>
              确定要删除会话 <strong>“{initial.name}”</strong> 吗？保存的密码也会一并清除。已打开的终端标签不受影响。
            </>
          }
          confirmLabel="删除会话"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            void (async () => {
              try {
                await backend.deleteProfile(initial.id);
                onDeleted(initial);
                onClose();
              } catch (err) {
                setError(asBackendError(err).message);
              }
            })();
          }}
        />
      )}
    </>
  );
}
