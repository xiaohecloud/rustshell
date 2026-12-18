import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Link2, Plus, Server, SquareTerminal, Unplug, X } from "lucide-react";
import type { SessionTab } from "../types";

interface TabBarProps {
  tabs: SessionTab[];
  activeKey: string | null;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  onNew: () => void;
  onDuplicate: (tab: SessionTab) => void;
  syncEnabled: boolean;
  syncActive: boolean;
  syncKeys: string[];
  syncCount: number;
  onOpenSync: () => void;
}

export function TabBar({ tabs, activeKey, onSelect, onClose, onNew, onDuplicate, syncEnabled, syncActive, syncKeys, syncCount, onOpenSync }: TabBarProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({ overflow: false, left: false, right: false });

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = { overflow: max > 1, left: el.scrollLeft > 1, right: el.scrollLeft < max - 1 };
    setScrollState((prev) =>
      prev.overflow === next.overflow && prev.left === next.left && prev.right === next.right ? prev : next,
    );
  }, []);

  // Vertical mouse wheel scrolls the tab strip horizontally when tabs overflow.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      event.preventDefault();
      el.scrollLeft += delta;
      updateScrollState();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [updateScrollState]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateScrollState);
      observer.observe(el);
      updateScrollState();
      return () => observer.disconnect();
    }
    window.addEventListener("resize", updateScrollState);
    updateScrollState();
    return () => window.removeEventListener("resize", updateScrollState);
  }, [updateScrollState]);

  const tabsSignature = tabs.map((tab) => tab.key + ":" + tab.title).join("|");
  useEffect(() => {
    updateScrollState();
  }, [tabsSignature, updateScrollState]);

  // Keep the active tab visible when tabs are added, closed, or switched with Ctrl+Tab.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !activeKey) return;
    const activeEl = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!activeEl) return;
    const containerRect = el.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const padding = 12;
    if (activeRect.left < containerRect.left) {
      el.scrollLeft -= containerRect.left - activeRect.left + padding;
    } else if (activeRect.right > containerRect.right) {
      el.scrollLeft += activeRect.right - containerRect.right + padding;
    }
    updateScrollState();
  }, [activeKey, tabsSignature, updateScrollState]);

  const scrollTabsBy = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(160, Math.round(el.clientWidth * 0.7)), behavior: "smooth" });
  };

  return (
    <div className="tabbar" role="tablist">
      <div className="tabbar-scroll" ref={scrollRef} onScroll={updateScrollState}>
        {tabs.map((tab) => {
          const active = tab.key === activeKey;
          const closed = tab.status === "closed";
          const disconnected = closed || Boolean(tab.sshDisconnected);
          return (
            <div
              key={tab.key}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              className={"tab" + (active ? " is-active" : "") + (closed ? " is-closed" : "") + (tab.sshDisconnected ? " is-ssh-disconnected" : "")}
              title={tab.title + " · " + tab.subtitle + "（双击复制会话并进入当前目录，中键关闭）" + (closed && tab.exitReason ? "\n" + tab.exitReason : "") + (tab.sshDisconnected ? "\nSSH 已断开，当前为本地终端" : "")}
              onClick={() => onSelect(tab.key)}
              onDoubleClick={(event) => {
                if ((event.target as HTMLElement).closest("button")) return;
                onDuplicate(tab);
              }}
              onMouseDown={(event) => {
                if (event.button === 1) event.preventDefault();
              }}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                  event.stopPropagation();
                  onClose(tab.key);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(tab.key);
                }
              }}
            >
              <span className={"tab-status " + (disconnected ? "is-closed" : "is-connected")} />
              <span className="tab-icon">
                {closed ? <Unplug size={14} /> : tab.kind === "ssh" ? <Server size={14} /> : <SquareTerminal size={14} />}
              </span>
              {syncEnabled && !closed && !tab.sshDisconnected && syncKeys.includes(tab.key) && (
                <span className="tab-sync-mark" title="参与同步输入"><Link2 size={12} /></span>
              )}
              <span className="tab-title">{tab.title}</span>
              <button
                className="tab-close"
                title="关闭标签 (Ctrl+Shift+W)"
                aria-label={"关闭 " + tab.title}
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.key);
                }}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
      {scrollState.overflow && (
        <div className="tab-scroll-controls">
          <button
            type="button"
            className="tab-scroll-btn"
            onClick={() => scrollTabsBy(-1)}
            disabled={!scrollState.left}
            title="向左滚动标签"
            aria-label="向左滚动标签"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            className="tab-scroll-btn"
            onClick={() => scrollTabsBy(1)}
            disabled={!scrollState.right}
            title="向右滚动标签"
            aria-label="向右滚动标签"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      )}
      <button className="tab-new" onClick={onNew} title="新建会话 (Ctrl+Shift+T)" aria-label="新建会话">
        <Plus size={16} />
      </button>
      <div className="tabbar-spacer" />
      <button
        type="button"
        className={"tab-sync-btn" + (syncActive ? " is-active" : syncEnabled ? " is-armed" : "")}
        onClick={onOpenSync}
        title={
          syncActive
            ? "同步输入已开启：组内 " + syncCount + " 个会话（点击管理）"
            : syncEnabled
              ? "同步输入已开启，但已选会话不足 2 个（点击管理）"
              : "同步输入：让多个会话同时接收输入"
        }
        aria-label="同步输入"
      >
        <Link2 size={14} />
        <span>同步输入</span>
        {syncEnabled && <span className="tab-sync-count">{syncCount}</span>}
      </button>
    </div>
  );
}
