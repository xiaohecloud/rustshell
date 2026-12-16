import { useEffect, useState } from "react";
import {
  Info,
  KeyRound,
  Moon,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Settings,
  ShieldCheck,
  Sun,
  Terminal,
  Trash,
} from "lucide-react";
import type {
  AppInfo,
  SessionDefaultsProfile,
  SessionDefaultsProfileInput,
  SessionDefaultsState,
  Settings as SettingsType,
  SshConfigInfo,
} from "../types";
import type { Backend } from "../lib/backend";
import { asBackendError } from "../lib/backend";
import {
  activeDefaultsProfile,
  attemptsChain,
  authMethodLabel,
  effectiveSessionDefaults,
  hasUsableSessionDefaults,
  profileHasStoredPassphrase,
  profileHasStoredPassword,
  profileQuickSummary,
} from "../lib/utils";
import { Modal } from "./Modal";
import { DefaultProfileEditor } from "./DefaultProfileEditor";
import { THEMES, getTheme } from "../lib/themes";

export const DEFAULT_SETTINGS: SettingsType = {
  theme: "dark",
  fontSize: 14,
  fontFamily: "'Cascadia Mono', 'JetBrains Mono', Consolas, 'Courier New', monospace",
  cursorStyle: "block",
  cursorBlink: true,
  scrollback: 10000,
  copyOnSelect: false,
  confirmOnClose: false,
  autoTrustHostKeys: false,
  useOpenSshConfig: true,
};

const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: "Cascadia Mono（系统字体，推荐）", value: "'Cascadia Mono', 'JetBrains Mono', Consolas, 'Courier New', monospace" },
  { label: "JetBrains Mono（内置）", value: "'JetBrains Mono', 'Cascadia Mono', Consolas, monospace" },
  { label: "Fira Code（内置）", value: "'Fira Code', 'Cascadia Mono', Consolas, monospace" },
  { label: "IBM Plex Mono（内置）", value: "'IBM Plex Mono', 'Cascadia Mono', Consolas, 'Microsoft YaHei UI', monospace" },
  { label: "Source Code Pro（内置）", value: "'Source Code Pro', 'Cascadia Mono', Consolas, 'Microsoft YaHei UI', monospace" },
  { label: "Geist Mono（内置）", value: "'Geist Mono', 'Cascadia Mono', Consolas, 'Microsoft YaHei UI', monospace" },
  { label: "Consolas（系统字体）", value: "Consolas, 'Courier New', monospace" },
];

function nextConfigName(profiles: SessionDefaultsProfile[]): string {
  const used = new Set(profiles.map((p) => p.name));
  for (let n = 1; n < 10000; n += 1) {
    const candidate = "配置" + n;
    if (!used.has(candidate)) return candidate;
  }
  return "新配置";
}

interface SettingsDialogProps {
  backend: Backend;
  settings: SettingsType;
  info: AppInfo;
  defaultsState: SessionDefaultsState;
  onChange: (next: SettingsType) => void;
  onSaveDefaultProfile: (input: SessionDefaultsProfileInput) => Promise<SessionDefaultsState>;
  onDeleteDefaultProfile: (id: string) => Promise<SessionDefaultsState>;
  onSetDefaultsEnabled: (enabled: boolean) => Promise<SessionDefaultsState>;
  onSetActiveDefault: (id: string) => Promise<SessionDefaultsState>;
  onConnectOpenSshAlias: (alias: string) => void;
  onClose: () => void;
}

interface EditorState {
  profile: SessionDefaultsProfile | null;
  initialDeleteConfirm?: boolean;
}

export function SettingsDialog({
  backend,
  settings,
  info,
  defaultsState,
  onChange,
  onSaveDefaultProfile,
  onDeleteDefaultProfile,
  onSetDefaultsEnabled,
  onSetActiveDefault,
  onConnectOpenSshAlias,
  onClose,
}: SettingsDialogProps) {
  const update = <K extends keyof SettingsType>(key: K, value: SettingsType[K]) => onChange({ ...settings, [key]: value });

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [defError, setDefError] = useState<string | null>(null);
  const [defBusy, setDefBusy] = useState<"toggle" | "active" | null>(null);
  const [sshConfigInfo, setSshConfigInfo] = useState<SshConfigInfo | null>(null);
  const [sshConfigLoading, setSshConfigLoading] = useState(false);
  const [sshConfigError, setSshConfigError] = useState<string | null>(null);

  const loadSshConfig = async () => {
    setSshConfigLoading(true);
    setSshConfigError(null);
    try {
      setSshConfigInfo(await backend.getSshConfigInfo());
    } catch (err) {
      setSshConfigError(asBackendError(err).message);
    } finally {
      setSshConfigLoading(false);
    }
  };

  useEffect(() => {
    void loadSshConfig();
  }, [backend]);

  const profiles = defaultsState.profiles;
  const activeProfile = activeDefaultsProfile(defaultsState);
  const effective = effectiveSessionDefaults(defaultsState);
  const previewTheme = getTheme(settings.theme);
  const previewTerm = previewTheme.terminal;
  const previewFontLabel = (FONT_OPTIONS.find((font) => font.value === settings.fontFamily)?.label ?? "自定义字体").split("（")[0];
  const previewCursorLabel = settings.cursorStyle === "block" ? "方块光标" : settings.cursorStyle === "underline" ? "下划线光标" : "竖线光标";

  const selectActive = async (id: string) => {
    if (defBusy || defaultsState.activeId === id) return;
    setDefBusy("active");
    setDefError(null);
    try {
      await onSetActiveDefault(id);
    } catch (err) {
      setDefError(asBackendError(err).message);
    } finally {
      setDefBusy(null);
    }
  };

  const toggleEnabled = async (next: boolean) => {
    if (defBusy) return;
    setDefBusy("toggle");
    setDefError(null);
    try {
      await onSetDefaultsEnabled(next);
    } catch (err) {
      setDefError(asBackendError(err).message);
    } finally {
      setDefBusy(null);
    }
  };

  const openAdd = () => {
    setDefError(null);
    setEditor({ profile: null });
  };
  const openEdit = (profile: SessionDefaultsProfile) => {
    setDefError(null);
    setEditor({ profile });
  };
  const openDelete = (profile: SessionDefaultsProfile) => {
    setDefError(null);
    setEditor({ profile, initialDeleteConfirm: true });
  };

  return (
    <>
      <Modal
        title="设置"
        subtitle="个性化外观与终端行为；默认会话属性支持多套配置与启用开关"
        icon={<Settings size={19} />}
        size="lg"
        dismissable={!editor}
        onClose={onClose}
        footer={
          <>
            <button className="btn btn-ghost footer-left" onClick={() => onChange({ ...DEFAULT_SETTINGS, autoTrustHostKeys: settings.autoTrustHostKeys, useOpenSshConfig: settings.useOpenSshConfig })} title="恢复外观与终端默认设置（不影响默认会话属性、自动信任与 OpenSSH 配置设置）">
              <RotateCcw size={14} /> 恢复外观默认
            </button>
            <div className="footer-right">
              <button className="btn btn-primary" onClick={onClose}>完成</button>
            </div>
          </>
        }
      >
        <div className="settings-layout">
          <div className="settings-sections">
            <section className="settings-section">
              <h3><Palette size={15} /> 外观</h3>
              <div className="field">
                <span className="field-label">界面主题</span>
                <div className="theme-cards" role="group" aria-label="界面主题">
                  {THEMES.map((theme) => {
                    const active = settings.theme === theme.id;
                    const ThemeIcon = theme.mode === "light" ? Sun : Moon;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        className={"theme-card" + (active ? " is-active" : "")}
                        onClick={() => update("theme", theme.id)}
                        title={theme.label}
                        aria-pressed={active}
                      >
                        <div className="theme-preview" style={{ background: theme.terminal.background, borderColor: theme.ui.border }}>
                          <span className="tp-sidebar" style={{ background: theme.ui.bgSidebar, borderRightColor: theme.ui.border }} />
                          <span className="tp-bar" style={{ background: theme.ui.bgTopbar, borderBottomColor: theme.ui.border }} />
                          <span className="tp-line tp-line-1" style={{ background: theme.ui.accent }} />
                          <span className="tp-line tp-line-2" style={{ background: theme.terminal.brightBlack ?? theme.ui.textMuted }} />
                          <span className="tp-dots">
                            <span style={{ background: theme.terminal.green }} />
                            <span style={{ background: theme.terminal.yellow ?? theme.terminal.brightYellow }} />
                            <span style={{ background: theme.terminal.red }} />
                            <span style={{ background: theme.terminal.magenta }} />
                            <span style={{ background: theme.terminal.blue ?? theme.terminal.brightBlue }} />
                          </span>
                        </div>
                        <span className="theme-card-label"><ThemeIcon size={13} /> {theme.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            <section className="settings-section">
              <h3><Terminal size={15} /> 终端</h3>
              <div className="form-grid">
                <div className="field span-6">
                  <label className="field-label" htmlFor="set-font">字体</label>
                  <select id="set-font" className="select" value={FONT_OPTIONS.some((f) => f.value === settings.fontFamily) ? settings.fontFamily : FONT_OPTIONS[0].value} onChange={(e) => update("fontFamily", e.target.value)}>
                    {FONT_OPTIONS.map((font) => (
                      <option key={font.value} value={font.value}>{font.label}</option>
                    ))}
                  </select>
                </div>
                <div className="field span-3">
                  <label className="field-label" htmlFor="set-size">字号 <span className="badge badge-accent">{settings.fontSize}px</span></label>
                  <input
                    id="set-size"
                    className="range"
                    type="range"
                    min={11}
                    max={24}
                    step={1}
                    value={settings.fontSize}
                    onChange={(e) => update("fontSize", Number(e.target.value))}
                  />
                </div>
                <div className="field span-3">
                  <span className="field-label">光标样式</span>
                  <div className="segmented">
                    {(["block", "underline", "bar"] as const).map((style) => (
                      <button key={style} type="button" className={settings.cursorStyle === style ? "is-active" : ""} onClick={() => update("cursorStyle", style)}>
                        {style === "block" ? "方块" : style === "underline" ? "下划线" : "竖线"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field span-3">
                  <label className="field-label" htmlFor="set-scrollback">回滚缓冲</label>
                  <select id="set-scrollback" className="select" value={settings.scrollback} onChange={(e) => update("scrollback", Number(e.target.value))}>
                    {[1000, 5000, 10000, 50000, 100000].map((n) => (
                      <option key={n} value={n}>{n.toLocaleString()} 行</option>
                    ))}
                  </select>
                </div>
                <div className="span-6 settings-checks">
                  <label className="checkbox">
                    <input type="checkbox" checked={settings.cursorBlink} onChange={(e) => update("cursorBlink", e.target.checked)} />
                    <span>光标闪烁</span>
                  </label>
                  <label className="checkbox">
                    <input type="checkbox" checked={settings.copyOnSelect} onChange={(e) => update("copyOnSelect", e.target.checked)} />
                    <span>选中文本后自动复制</span>
                  </label>
                  <label className="checkbox">
                    <input type="checkbox" checked={settings.confirmOnClose} onChange={(e) => update("confirmOnClose", e.target.checked)} />
                    <span>关闭已连接的标签页前确认</span>
                  </label>
                </div>
              </div>
            </section>

            <section className="settings-section">
              <h3><Server size={15} /> 默认会话属性</h3>
              <p className="defaults-intro">
                为不保存的临时连接配置多套命名属性，每套配置可以包含多个<strong>按顺序尝试的认证方式</strong>（例如“配置1：① root + 公钥 ② root + 密码 ③ deploy + 公钥”）。启用后，顶部快速连接会使用当前选中的配置直连并依次尝试各认证方式，<strong>不会创建已保存会话</strong>；新建会话对话框也会自动带入当前配置。
              </p>
              {defError && <div className="form-error-banner" role="alert">{defError}</div>}

              <div className="defaults-master">
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={defaultsState.enabled}
                    onChange={(e) => void toggleEnabled(e.target.checked)}
                    disabled={defBusy !== null}
                    aria-label="启用默认会话属性"
                  />
                  <span className="switch-slider" />
                </label>
                <div className="defaults-master-text">
                  <strong>{defaultsState.enabled ? "默认会话属性：已启用" : "默认会话属性：已关闭"}</strong>
                  <span>
                    {defaultsState.enabled
                      ? effective
                        ? "快速连接和新建会话将自动应用当前选中的配置；输入主机回车即可直连且不保存会话。"
                        : "请添加并选中一套配置，随后快速连接就会使用它直连。"
                      : "快速连接将打开连接对话框，新建会话也不会预填默认属性；已有配置会保留，可随时重新启用。"}
                  </span>
                </div>
              </div>

              {profiles.length === 0 ? (
                <div className="defaults-empty">
                  <span>还没有默认配置。添加一套“root + 公钥”或“用户名 + 密码”配置后，连接大量机器时可直接输入主机免保存连接。</span>
                  <button type="button" className="btn btn-primary btn-sm" onClick={openAdd}>
                    <Plus size={14} /> 添加配置
                  </button>
                </div>
              ) : (
                <div className="defaults-config-list" role="radiogroup" aria-label="默认配置列表">
                  {profiles.map((profile) => {
                    const isActive = activeProfile?.id === profile.id;
                    return (
                      <div key={profile.id} className={"defaults-config-row" + (isActive ? " is-active" : "") + (!defaultsState.enabled ? " is-muted" : "")}>
                        <label className="defaults-radio" title="设为当前使用">
                          <input
                            type="radio"
                            name="active-default-profile"
                            checked={isActive}
                            onChange={() => void selectActive(profile.id)}
                            disabled={defBusy !== null}
                            aria-label={"使用配置 " + profile.name}
                          />
                        </label>
                        <button type="button" className="defaults-config-main" onClick={() => openEdit(profile)} title="点击编辑配置">
                          <span className="defaults-config-name">
                            <span className="defaults-config-title">{profile.name}</span>
                            {isActive && <span className="badge badge-accent">当前使用</span>}
                            {profile.attempts.length > 1 && <span className="defaults-tag">{profile.attempts.length} 种方式</span>}
                            {profileHasStoredPassword(profile) && <span className="defaults-tag">已存密码</span>}
                            {profileHasStoredPassphrase(profile) && <span className="defaults-tag">已存口令</span>}
                          </span>
                          <span
                            className="defaults-config-sub"
                            title={profile.attempts
                              .map((a, i) => (i + 1) + ". " + a.username + " · " + authMethodLabel(a.authMethod) + (a.authMethod === "key" && a.privateKeyPath ? " · " + a.privateKeyPath : ""))
                              .join("\n")}
                          >
                            {attemptsChain(profile.attempts)} · 端口 {profile.port}
                          </span>
                        </button>
                        <div className="defaults-config-actions">
                          <button type="button" className="icon-btn icon-btn-sm" title="编辑配置" aria-label={"编辑配置 " + profile.name} onClick={() => openEdit(profile)}>
                            <Pencil size={14} />
                          </button>
                          <button type="button" className="icon-btn icon-btn-sm defaults-delete-btn" title="删除配置" aria-label={"删除配置 " + profile.name} onClick={() => openDelete(profile)}>
                            <Trash size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {profiles.length > 0 && (
                <div className="defaults-list-foot">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={openAdd}>
                    <Plus size={14} /> 添加配置
                  </button>
                  <span className="defaults-list-hint">点击圆点选择“当前使用”的配置；顶部快速连接会按当前配置的认证方式顺序逐个尝试，不保存会话。</span>
                </div>
              )}

              <div className={"defaults-summary" + (effective && hasUsableSessionDefaults(effective) ? " is-ready" : "")}>
                <Info size={14} />
                <span>
                  {!defaultsState.enabled
                    ? "默认会话属性已关闭：可打开上方开关重新启用；快速连接将回退为弹出连接对话框。"
                    : effective
                      ? hasUsableSessionDefaults(effective)
                        ? "当前将使用 " + (activeProfile ? profileQuickSummary(activeProfile) : "") + "；快速连接输入主机后回车会按顺序尝试全部认证方式，不保存会话。"
                        : "当前配置缺少可用的用户名或私钥文件，快速连接会回退为弹出连接对话框。"
                      : "添加并选中一套配置后，快速连接将使用默认属性直连。"}
                </span>
              </div>

              <div className="callout callout-info settings-note">
                <ShieldCheck size={16} />
                <div>
                  <strong>默认属性与主机密钥</strong>
                  <p>快速直连不会保存会话，首次连接新主机默认需核对并信任 SHA-256 主机指纹（保存在 known_hosts.json）；可在下方开启“自动信任新服务器密钥”跳过首次确认。默认密码 / 口令仅在勾选“记住”时加密保存，且只用于匹配的默认用户名或默认私钥文件。</p>
                </div>
              </div>
            </section>

            <section className="settings-section">
              <h3><KeyRound size={15} /> OpenSSH 配置</h3>
              <div className="settings-trust">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={settings.useOpenSshConfig}
                    onChange={(e) => {
                      update("useOpenSshConfig", e.target.checked);
                      if (e.target.checked) void loadSshConfig();
                    }}
                  />
                  <span>读取本机 OpenSSH 配置（~/.ssh/config）并使用 ProxyJump 跳板机</span>
                </label>
                <div className="field-hint">
                  开启后，快速连接或新建会话输入配置中的别名、以及匹配 <code>Match originalhost</code> 的地址时，会自动套用 HostName、User、Port、IdentityFile 与 ProxyJump，效果类似在 cmd 中直接执行 <code>ssh 别名</code>。
                </div>
              </div>
              <div className="ssh-config-card">
                <div className="ssh-config-head">
                  <div className="ssh-config-path" title={sshConfigInfo?.path ?? "~/.ssh/config"}>
                    <KeyRound size={13} />
                    <code>{sshConfigInfo?.path ?? "~/.ssh/config"}</code>
                  </div>
                  <button
                    type="button"
                    className="icon-btn icon-btn-sm"
                    title="重新读取 OpenSSH 配置"
                    aria-label="重新读取 OpenSSH 配置"
                    onClick={() => void loadSshConfig()}
                    disabled={sshConfigLoading}
                  >
                    <RefreshCw size={13} className={sshConfigLoading ? "spin" : ""} />
                  </button>
                </div>
                {sshConfigError ? (
                  <div className="ssh-config-empty ssh-config-error">{sshConfigError}</div>
                ) : sshConfigInfo?.error ? (
                  <div className="ssh-config-empty ssh-config-error">{sshConfigInfo.error}</div>
                ) : !sshConfigInfo ? (
                  <div className="ssh-config-empty">正在读取…</div>
                ) : !sshConfigInfo.exists ? (
                  <div className="ssh-config-empty">未找到 OpenSSH 配置文件，可创建 {sshConfigInfo.path} 后点击刷新。</div>
                ) : sshConfigInfo.hosts.length === 0 && sshConfigInfo.matches.length === 0 ? (
                  <div className="ssh-config-empty">配置文件中没有 Host 或 Match 规则。</div>
                ) : (
                  <>
                    {sshConfigInfo.hosts.length > 0 && (
                      <div className="ssh-config-group">
                        <div className="ssh-config-group-title">
                          Host 别名 <span>{sshConfigInfo.hosts.length}</span>
                        </div>
                        {sshConfigInfo.hosts.map((item, index) => (
                          <div className="ssh-config-row" key={item.pattern + "-" + index}>
                            <div className="ssh-config-row-main">
                              <code>{item.pattern}</code>
                              <span title={item.summary}>{item.summary}</span>
                            </div>
                            {item.connectable && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={!settings.useOpenSshConfig}
                                title={settings.useOpenSshConfig ? "按 OpenSSH 配置连接该别名" : "请先启用上方开关"}
                                onClick={() => onConnectOpenSshAlias(item.connectable as string)}
                              >
                                连接
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {sshConfigInfo.matches.length > 0 && (
                      <div className="ssh-config-group">
                        <div className="ssh-config-group-title">
                          Match 规则 <span>{sshConfigInfo.matches.length}</span>
                        </div>
                        {sshConfigInfo.matches.map((item, index) => (
                          <div className="ssh-config-row" key={item.rule + "-" + index}>
                            <div className="ssh-config-row-main">
                              <code>{item.rule}</code>
                              <span title={item.summary}>{item.summary}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
              <div className="callout callout-info settings-note">
                <KeyRound size={16} />
                <div>
                  <strong>跳板机与私钥</strong>
                  <p>支持 Host 别名、Match originalhost / host / user、%h 等常见替换、IdentityFile（未配置时按顺序尝试默认 ~/.ssh/id_ed25519、id_rsa 等）以及多级 ProxyJump。跳板机使用其配置或默认私钥认证；暂不支持跳板机密码、加密跳板机私钥口令与 ProxyCommand。</p>
                </div>
              </div>
            </section>

            <section className="settings-section">
              <h3><ShieldCheck size={15} /> 安全与数据</h3>
              <div className="about-grid">
                <div className="about-row"><span>版本</span><strong>RustShell {info.version}</strong></div>
                <div className="about-row"><span>运行平台</span><strong>{info.os} · {info.arch}</strong></div>
                <div className="about-row"><span>数据目录</span><code title={info.dataDir}>{info.dataDir}</code></div>
              </div>
              <div className="settings-trust">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={settings.autoTrustHostKeys}
                    onChange={(e) => update("autoTrustHostKeys", e.target.checked)}
                  />
                  <span>自动信任新服务器密钥（不再弹出“确认服务器身份”）</span>
                </label>
                <div className="field-hint">开启后，首次连接未知主机将自动信任并继续登录，指纹仍会保存到 known_hosts.json；已记录的主机密钥发生变化时仍会弹出警告，避免误连到被替换的服务器。</div>
              </div>
              <div className="callout callout-info settings-note">
                <ShieldCheck size={16} />
                <div>
                  <strong>本机加密存储</strong>
                  <p>勾选“记住”的会话密码、默认密码和私钥口令使用 AES-256-GCM 加密后写入应用数据目录；主机密钥默认采用首次使用即确认（TOFU）策略——开启“自动信任新服务器密钥”后跳过首次确认，密钥变化时仍会发出警告。</p>
                </div>
              </div>
            </section>
          </div>

          <aside className="settings-preview">
            <div className="settings-preview-title"><Info size={13} /> 实时预览</div>
            <div
              className="settings-preview-term"
              style={{
                fontFamily: settings.fontFamily,
                fontSize: settings.fontSize + "px",
                background: previewTerm.background,
                color: previewTerm.foreground,
                borderColor: previewTheme.mode === "light" ? "rgba(15, 23, 42, 0.14)" : "rgba(148, 163, 184, 0.18)",
              }}
            >
              <div>
                <span style={{ color: previewTerm.green }}>dev@web</span>:
                <span style={{ color: previewTerm.blue }}>~</span>$ ls
              </div>
              <div style={{ color: previewTerm.brightBlack ?? previewTheme.ui.textMuted }}>README.md  src/</div>
              <div>
                <span style={{ color: previewTerm.green }}>dev@web</span>:
                <span style={{ color: previewTerm.blue }}>~</span>
                {"$ "}
                <span
                  className={"t-cursor is-" + settings.cursorStyle}
                  style={{
                    background: previewTerm.cursor ?? previewTheme.ui.accent,
                    animation: settings.cursorBlink ? undefined : "none",
                  }}
                >
                  {" "}
                </span>
              </div>
            </div>
            <p className="settings-preview-hint">
              {previewTheme.label} · {previewFontLabel} · {settings.fontSize}px · {previewCursorLabel}
              {settings.cursorBlink ? "（闪烁）" : "（不闪烁）"}；设置会立即应用到所有已打开的终端。
            </p>
          </aside>
        </div>
      </Modal>

      {editor && (
        <DefaultProfileEditor
          key={(editor.profile?.id ?? "new") + (editor.initialDeleteConfirm ? "-delete" : "")}
          backend={backend}
          profile={editor.profile}
          suggestedName={nextConfigName(profiles)}
          initialDeleteConfirm={editor.initialDeleteConfirm}
          onSave={onSaveDefaultProfile}
          onDelete={onDeleteDefaultProfile}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}
