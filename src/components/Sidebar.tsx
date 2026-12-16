import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Lock,
  Monitor,
  Pencil,
  Play,
  Plus,
  Search,
  Server,
  SquareTerminal,
  Trash,
  X,
} from "lucide-react";
import type { AppInfo, Profile } from "../types";
import { profileSubtitle, shellLabel } from "../lib/utils";

interface SidebarProps {
  info: AppInfo | null;
  profiles: Profile[];
  activeProfileId?: string;
  connectedProfileIds: Set<string>;
  connectingLabel: string | null;
  onConnectProfile: (profile: Profile) => void;
  onEditProfile: (profile: Profile) => void;
  onDeleteProfile: (profile: Profile) => void;
  onNewProfile: () => void;
  onLocalQuick: (shellId: string) => void;
}

export function Sidebar({
  info,
  profiles,
  activeProfileId,
  connectedProfileIds,
  connectingLabel,
  onConnectProfile,
  onEditProfile,
  onDeleteProfile,
  onNewProfile,
  onLocalQuick,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter((p) => {
      const haystack = [p.name, p.group, p.host, p.username, p.kind === "local" ? shellLabel(info, p.localShell) : ""].join(" ").toLowerCase();
      return haystack.includes(q);
    });
  }, [info, profiles, query]);

  const groups = useMemo(() => {
    const map = new Map<string, Profile[]>();
    for (const profile of filtered) {
      const key = profile.group || "默认分组";
      const list = map.get(key);
      if (list) list.push(profile);
      else map.set(key, [profile]);
    }
    return Array.from(map.entries()).sort((a, b) => {
      if (a[0] === "默认分组") return -1;
      if (b[0] === "默认分组") return 1;
      return a[0].localeCompare(b[0]);
    });
  }, [filtered]);

  const toggleGroup = (name: string) => {
    setCollapsed((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const searching = query.trim().length > 0;

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="sidebar-title">
          <h2>会话管理</h2>
          <span className="count-pill">{profiles.length}</span>
        </div>
        <button className="icon-btn sidebar-add" onClick={onNewProfile} title="新建会话 (Ctrl+Shift+T)" aria-label="新建会话">
          <Plus size={18} />
        </button>
      </div>

      <div className="sidebar-search">
        <Search size={14} />
        <input
          value={query}
          placeholder="搜索会话、主机或用户名…"
          aria-label="搜索会话"
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <button className="search-clear" onClick={() => setQuery("")} title="清空搜索" aria-label="清空搜索">
            <X size={13} />
          </button>
        )}
      </div>

      <div className="sidebar-scroll">
        {info && info.localShells.length > 0 && (
          <section className="sidebar-section">
            <div className="section-label">
              <span><Monitor size={12} /> 快速启动</span>
              <span className="section-hint">本地</span>
            </div>
            <div className="quick-shells">
              {info.localShells.map((shell) => (
                <button key={shell.id} className="quick-shell" onClick={() => onLocalQuick(shell.id)} title={"打开 " + shell.label + "（" + shell.program + "）"} disabled={Boolean(connectingLabel)}>
                  <span className="quick-shell-icon"><SquareTerminal size={15} /></span>
                  <span className="quick-shell-main">
                    <span className="quick-shell-name">{shell.label}</span>
                    <span className="quick-shell-desc">{shell.description}</span>
                  </span>
                  <Play size={13} className="quick-shell-play" />
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="sidebar-section">
          <div className="section-label">
            <span><Server size={12} /> 已保存会话</span>
            <span className="section-hint">{filtered.length} 个</span>
          </div>

          {groups.length === 0 && (
            <div className="sidebar-empty">
              {searching ? (
                <>
                  <Search size={20} />
                  <p>没有找到匹配“{query.trim()}”的会话</p>
                  <button className="btn btn-secondary btn-sm" onClick={() => setQuery("")}>清除搜索</button>
                </>
              ) : (
                <>
                  <div className="sidebar-empty-art"><Server size={22} /></div>
                  <p>还没有保存的会话</p>
                  <span>保存常用服务器，随时一键连接</span>
                  <button className="btn btn-primary btn-sm" onClick={onNewProfile}><Plus size={14} /> 新建会话</button>
                </>
              )}
            </div>
          )}

          {groups.map(([groupName, items]) => {
            const isCollapsed = !searching && Boolean(collapsed[groupName]);
            return (
              <div className="session-group" key={groupName}>
                <button className="group-head" onClick={() => toggleGroup(groupName)} aria-expanded={!isCollapsed}>
                  {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  {isCollapsed ? <Folder size={14} /> : <FolderOpen size={14} />}
                  <span className="group-name">{groupName}</span>
                  <span className="group-count">{items.length}</span>
                </button>
                {!isCollapsed && (
                  <div className="group-items">
                    {items.map((profile) => {
                      const isActive = profile.id === activeProfileId;
                      const isConnected = connectedProfileIds.has(profile.id);
                      const isLocal = profile.kind === "local";
                      return (
                        <div
                          key={profile.id}
                          className={"session-row" + (isActive ? " is-active" : "")}
                          role="button"
                          tabIndex={0}
                          title={profileSubtitle(profile, info) + " — 点击连接"}
                          onClick={() => onConnectProfile(profile)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onConnectProfile(profile);
                            }
                          }}
                        >
                          <span className={"session-icon " + (isLocal ? "is-local" : "is-ssh")}>
                            {isLocal ? <SquareTerminal size={15} /> : <Server size={15} />}
                          </span>
                          <span className="session-main">
                            <span className="session-name">
                              {profile.name}
                              {isConnected && <span className="online-dot" title="已连接" />}
                            </span>
                            <span className="session-sub">{profileSubtitle(profile, info)}</span>
                          </span>
                          <span className="session-actions">
                            <button
                              className="row-action"
                              title="连接"
                              aria-label={"连接 " + profile.name}
                              onClick={(event) => {
                                event.stopPropagation();
                                onConnectProfile(profile);
                              }}
                            >
                              <Play size={13} />
                            </button>
                            <button
                              className="row-action"
                              title="编辑会话"
                              aria-label={"编辑 " + profile.name}
                              onClick={(event) => {
                                event.stopPropagation();
                                onEditProfile(profile);
                              }}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              className="row-action row-action-danger"
                              title="删除会话"
                              aria-label={"删除 " + profile.name}
                              onClick={(event) => {
                                event.stopPropagation();
                                onDeleteProfile(profile);
                              }}
                            >
                              <Trash size={13} />
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      </div>

      <div className="sidebar-foot" title={info ? "凭据保存在 " + info.dataDir : undefined}>
        <Lock size={12} />
        <span>凭据已加密存储于本机</span>
      </div>
    </aside>
  );
}
