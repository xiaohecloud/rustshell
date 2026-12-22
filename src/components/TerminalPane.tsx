import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Eraser,
  ListChecks,
  RotateCcw,
  Search,
  Unplug,
  X,
} from "lucide-react";
import type { Backend } from "../lib/backend";
import type { SessionTab, Settings } from "../types";
import { terminalThemeFor } from "../lib/themes";
import { parsePromptCwd } from "../lib/sessionCwd";
import { extractTabbedSelection, restoreTabsFromRawLines } from "../lib/terminalCopy";

interface TerminalPaneProps {
  backend: Backend;
  tab: SessionTab;
  active: boolean;
  settings: Settings;
  registerTerminalHandler: (sessionId: string, handler: (data: Uint8Array) => void) => () => void;
  /** Sends user input; the app may broadcast it to other sessions in the sync group. */
  onInput: (sessionId: string, data: string) => Promise<void>;
  onResize: (key: string, cols: number, rows: number) => void;
  onCloseTab: (key: string) => void;
  onReconnect: (tab: SessionTab) => void;
  onNotify: (kind: "success" | "error" | "info", message: string) => void;
  /** Optional working-directory hint parsed from rendered shell prompts. */
  onCwdHint?: (sessionId: string, hint: string) => void;
}

interface MenuState {
  x: number;
  y: number;
  hasSelection: boolean;
}

const SEARCH_OPTIONS = {
  caseSensitive: false,
};

const MAX_COUNT_SCAN_LINES = 20000;

/** Counts visible occurrences of a query in the current terminal buffer (capped). */
function countMatches(term: Terminal, query: string): number {
  const needle = query.toLowerCase();
  if (!needle) return 0;
  const buffer = term.buffer.active;
  const start = Math.max(0, buffer.length - MAX_COUNT_SCAN_LINES);
  let count = 0;
  for (let row = start; row < buffer.length; row += 1) {
    const line = buffer.getLine(row)?.translateToString(true) ?? "";
    if (!line) continue;
    const haystack = line.toLowerCase();
    let from = 0;
    while (from <= haystack.length - needle.length) {
      const found = haystack.indexOf(needle, from);
      if (found < 0) break;
      count += 1;
      if (count >= 999) return 999;
      from = found + Math.max(1, needle.length);
    }
  }
  return count;
}

export function TerminalPane({
  backend,
  tab,
  active,
  settings,
  registerTerminalHandler,
  onInput,
  onResize,
  onCloseTab,
  onReconnect,
  onNotify,
  onCwdHint,
}: TerminalPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);

  const settingsRef = useRef(settings);
  const activeRef = useRef(active);
  const statusRef = useRef(tab.status);
  const rawLogRef = useRef<{ lines: string[]; partial: string }>({ lines: [], partial: "" });
  const onNotifyRef = useRef(onNotify);
  const onCwdHintRef = useRef(onCwdHint);
  const onInputRef = useRef(onInput);
  const onResizeRef = useRef(onResize);
  const fitTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const recountTimerRef = useRef<number | null>(null);
  const inputErrorRef = useRef(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);

  const queryRef = useRef(query);
  const searchOpenRef = useRef(searchOpen);

  settingsRef.current = settings;
  activeRef.current = active;
  statusRef.current = tab.status;
  onNotifyRef.current = onNotify;
  onCwdHintRef.current = onCwdHint;
  onInputRef.current = onInput;
  onResizeRef.current = onResize;
  queryRef.current = query;
  searchOpenRef.current = searchOpen;

  const scheduleFit = useCallback(() => {
    if (fitTimerRef.current !== null) window.cancelAnimationFrame(fitTimerRef.current);
    fitTimerRef.current = window.requestAnimationFrame(() => {
      fitTimerRef.current = null;
      if (!activeRef.current) return;
      const fit = fitRef.current;
      const host = hostRef.current;
      if (!fit || !host || host.clientWidth < 20 || host.clientHeight < 20) return;
      try {
        fit.fit();
      } catch {
        // Terminal not measurable yet.
      }
    });
  }, []);

  const copySelection = useCallback(async () => {
    const term = termRef.current;
    if (!term) return;
    const plain = term.getSelection();
    if (!plain) return;
    let selection = plain;
    try {
      const pos = term.getSelectionPosition();
      if (pos) {
        const tabbed = extractTabbedSelection(
          (y) => term.buffer.active.getLine(y),
          { start: { x: pos.start.x, y: pos.start.y }, end: { x: pos.end.x, y: pos.end.y } },
          plain,
        );
        if (tabbed !== null) selection = tabbed;
      }
    } catch {
      // Fall back to xterm's plain selection text.
    }
    // Prefer the exact raw PTY lines (tabs and spaces preserved) when a selected
    // logical line matches recent output; this also survives wrapping/reflow.
    selection = restoreTabsFromRawLines(plain, rawLogRef.current.lines, selection);
    await backend.writeClipboard(selection);
  }, [backend]);

  const pasteClipboard = useCallback(async () => {
    const term = termRef.current;
    if (!term || statusRef.current !== "connected") return;
    let text = await backend.readClipboard();
    if (text) {
      // Without bracketed paste, bash/readline treats a pasted tab as a
      // completion key and can swallow the separator between spreadsheet cells.
      // Single-line tab-separated clipboard content is safer as spaces in that
      // mode; bracketed-paste-capable shells keep the exact clipboard text.
      if (!term.modes.bracketedPasteMode && text.includes("\t") && !/[\r\n]/.test(text)) {
        text = text.replace(/\t/g, " ");
      }
      term.paste(text);
    } else {
      onNotifyRef.current("info", "剪贴板为空，或当前环境不允许读取剪贴板");
    }
  }, [backend]);

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    window.setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 0);
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setQuery("");
    setMatchCount(null);
    searchRef.current?.clearDecorations();
    termRef.current?.clearSelection();
    termRef.current?.focus();
  }, []);

  const runSearch = useCallback((needle: string, direction: "next" | "prev", incremental: boolean) => {
    const addon = searchRef.current;
    const term = termRef.current;
    if (!addon || !term) return;
    if (!needle) {
      term.clearSelection();
      setMatchCount(null);
      return;
    }
    const options = incremental ? { ...SEARCH_OPTIONS, incremental: true } : SEARCH_OPTIONS;
    if (direction === "next") addon.findNext(needle, options);
    else addon.findPrevious(needle, options);
    setMatchCount(countMatches(term, needle));
  }, []);

  // Create the xterm instance once for this tab/session.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const initial = settingsRef.current;
    const term = new Terminal({
      cursorBlink: initial.cursorBlink,
      cursorStyle: initial.cursorStyle,
      fontFamily: initial.fontFamily,
      fontSize: initial.fontSize,
      fontWeight: 400,
      fontWeightBold: 700,
      lineHeight: 1.15,
      letterSpacing: 0,
      scrollback: initial.scrollback,
      theme: terminalThemeFor(initial.theme),
      allowTransparency: false,
      convertEol: false,
      macOptionIsMeta: true,
      rightClickSelectsWord: false,
      smoothScrollDuration: 90,
      scrollOnUserInput: true,
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    const links = new WebLinksAddon((event, uri) => {
      event.preventDefault();
      void backend.openExternal(uri).catch((err) => {
        onNotifyRef.current("error", "无法打开链接：" + (err instanceof Error ? err.message : String(err)));
      });
    });
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(links);
    term.open(host);
    termRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;

    // Coalesce window-drag resize events into one final window_change. Sending a
    // resize for every drag frame makes bash/readline redraw the prompt repeatedly
    // and leaves duplicated prompt/input lines in the scrollback.
    let resizeTimer: number | null = null;
    let pendingCols = term.cols;
    let pendingRows = term.rows;
    let lastSentSize = "";
    const scheduleRemoteResize = (cols: number, rows: number) => {
      pendingCols = cols;
      pendingRows = rows;
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        if (statusRef.current !== "connected") return;
        const sizeKey = pendingCols + "x" + pendingRows;
        if (sizeKey === lastSentSize) return;
        lastSentSize = sizeKey;
        void backend.resizeSession(tab.sessionId, pendingCols, pendingRows).catch(() => undefined);
      }, 200);
    };

    // Register before the initial fit so the real measured size reaches the
    // remote PTY; otherwise readline keeps the estimated size and can overwrite
    // the prompt when typing long commands.
    const resizeDisposable = term.onResize((size) => {
      onResizeRef.current(tab.key, size.cols, size.rows);
      scheduleRemoteResize(size.cols, size.rows);
    });

    try {
      fit.fit();
    } catch {
      // ignore initial measurement errors
    }
    if (statusRef.current === "connected") {
      // Always push the measured size once, even when it equals xterm's default
      // (80x24) and fit.fit() did not emit onResize.
      onResizeRef.current(tab.key, term.cols, term.rows);
      lastSentSize = term.cols + "x" + term.rows;
      void backend.resizeSession(tab.sessionId, term.cols, term.rows).catch(() => undefined);
    }

    rawLogRef.current = { lines: [], partial: "" };
    let promptScanTimer: number | null = null;
    const scanPrompt = () => {
      promptScanTimer = null;
      if (!onCwdHintRef.current) return;
      try {
        const buffer = term.buffer.active;
        const row = Math.min(buffer.length - 1, buffer.baseY + buffer.cursorY);
        for (let current = row; current >= Math.max(0, row - 6); current -= 1) {
          const text = buffer.getLine(current)?.translateToString(true) ?? "";
          if (!text.trim()) continue;
          const hint = parsePromptCwd(text);
          if (hint) onCwdHintRef.current(tab.sessionId, hint);
          break;
        }
      } catch {
        // Best-effort hint; ignore parser/terminal read errors.
      }
    };

    const rawDecoder = new TextDecoder("utf-8");
    const unregister = registerTerminalHandler(tab.sessionId, (bytes) => {
      const rawLog = rawLogRef.current;
      rawLog.partial += rawDecoder.decode(bytes, { stream: true });
      let newlineIndex = rawLog.partial.indexOf("\n");
      while (newlineIndex >= 0) {
        rawLog.lines.push(rawLog.partial.slice(0, newlineIndex).replace(/\r+$/, ""));
        rawLog.partial = rawLog.partial.slice(newlineIndex + 1);
        newlineIndex = rawLog.partial.indexOf("\n");
      }
      if (rawLog.lines.length > 4000) rawLog.lines.splice(0, rawLog.lines.length - 4000);
      if (rawLog.partial.length > 200000) rawLog.partial = rawLog.partial.slice(-200000);
      term.write(bytes);
      if (onCwdHintRef.current) {
        if (promptScanTimer !== null) window.clearTimeout(promptScanTimer);
        promptScanTimer = window.setTimeout(scanPrompt, 90);
      }
      if (searchOpenRef.current && queryRef.current) {
        if (recountTimerRef.current !== null) window.clearTimeout(recountTimerRef.current);
        recountTimerRef.current = window.setTimeout(() => {
          recountTimerRef.current = null;
          if (searchOpenRef.current && queryRef.current) setMatchCount(countMatches(term, queryRef.current));
        }, 180);
      }
    });

    const dataDisposable = term.onData((data) => {
      if (statusRef.current !== "connected") return;
      void onInputRef.current(tab.sessionId, data).catch((err) => {
        if (inputErrorRef.current) return;
        inputErrorRef.current = true;
        onNotifyRef.current("error", "发送输入失败：" + (err instanceof Error ? err.message : String(err)));
        window.setTimeout(() => {
          inputErrorRef.current = false;
        }, 2500);
      });
    });

    const selectionDisposable = term.onSelectionChange(() => {
      if (!settingsRef.current.copyOnSelect || !term.hasSelection()) return;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        void copySelection();
      }, 160);
    });

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
      const key = event.key.toLowerCase();
      const ctrl = event.ctrlKey || event.metaKey;
      // Let Ctrl+F1..Ctrl+F12 reach the global quick-command shortcut handler.
      if (ctrl && !event.altKey && /^f([1-9]|1[0-2])$/.test(key)) return false;
      if (ctrl && event.shiftKey && key === "c") {
        void copySelection();
        return false;
      }
      if (ctrl && !event.altKey && key === "v") {
        // Handle both Ctrl+V and Ctrl+Shift+V ourselves and prevent the browser's
        // default paste into xterm's textarea. Without preventDefault, the native
        // paste event fires in addition to the manual clipboard read, sending the
        // pasted text to the terminal twice.
        event.preventDefault();
        event.stopPropagation();
        void pasteClipboard();
        return false;
      }
      if (ctrl && event.shiftKey && key === "f") {
        event.preventDefault();
        openSearch();
        return false;
      }
      if (ctrl && event.shiftKey && key === "r") {
        // Reconnect is handled by the app's global shortcut; never let the browser reload.
        event.preventDefault();
        return false;
      }
      if (ctrl && key === "tab") return false;
      if (ctrl && !event.shiftKey && key === ",") return false;
      if (ctrl && event.shiftKey && (key === "t" || key === "w")) return false;
      if (event.key === "Escape" && searchOpenRef.current) {
        closeSearch();
        return false;
      }
      return true;
    });

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const hasSelection = term.hasSelection();
      const menuWidth = 188;
      const menuHeight = 152;
      const x = Math.min(event.clientX, window.innerWidth - menuWidth - 8);
      const y = Math.min(event.clientY, window.innerHeight - menuHeight - 8);
      setMenu({ x: Math.max(8, x), y: Math.max(8, y), hasSelection });
    };
    host.addEventListener("contextmenu", onContextMenu);

    const observer = new ResizeObserver(() => scheduleFit());
    observer.observe(host);

    term.focus();
    void backend.startSession(tab.sessionId).catch((err) => {
      onNotifyRef.current("error", "启动终端会话失败：" + (err instanceof Error ? err.message : String(err)));
    });
    scheduleFit();

    return () => {
      if (fitTimerRef.current !== null) window.cancelAnimationFrame(fitTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (recountTimerRef.current !== null) window.clearTimeout(recountTimerRef.current);
      if (promptScanTimer !== null) window.clearTimeout(promptScanTimer);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      observer.disconnect();
      host.removeEventListener("contextmenu", onContextMenu);
      unregister();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      selectionDisposable.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
      term.dispose();
    };
  }, [backend, closeSearch, copySelection, openSearch, pasteClipboard, registerTerminalHandler, scheduleFit, tab.key, tab.sessionId]);

  // Apply live settings changes.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = settings.fontSize;
    term.options.fontFamily = settings.fontFamily;
    term.options.cursorStyle = settings.cursorStyle;
    term.options.cursorBlink = settings.cursorBlink;
    term.options.scrollback = settings.scrollback;
    term.options.theme = terminalThemeFor(settings.theme);
    scheduleFit();
  }, [scheduleFit, settings.cursorBlink, settings.cursorStyle, settings.fontFamily, settings.fontSize, settings.scrollback, settings.theme]);

  // Fit and focus when this pane becomes active.
  useEffect(() => {
    if (!active) return;
    scheduleFit();
    const timer = window.setTimeout(() => {
      scheduleFit();
      termRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [active, scheduleFit]);

  // Focus the search field when opening the overlay.
  useEffect(() => {
    if (!searchOpen) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [searchOpen]);

  // Close the context menu on outside click or Escape.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const menuAction = (action: "copy" | "paste" | "selectAll" | "clear") => {
    const term = termRef.current;
    setMenu(null);
    if (!term) return;
    if (action === "copy") {
      void copySelection();
      term.focus();
    } else if (action === "paste") {
      term.focus();
      void pasteClipboard();
    } else if (action === "selectAll") {
      term.selectAll();
      term.focus();
    } else if (action === "clear") {
      term.clear();
      term.focus();
    }
  };

  const closed = tab.status === "closed";
  const resultLabel = query ? (matchCount === null ? "" : matchCount === 0 ? "无结果" : (matchCount >= 999 ? "999+" : String(matchCount)) + " 处匹配") : "";

  return (
    <div
      className={"terminal-pane" + (active ? " is-active" : "") + (closed ? " is-closed" : "")}
      aria-hidden={!active}
      onMouseDown={(event) => {
        if (!active) return;
        const target = event.target as HTMLElement;
        if (target.closest(".term-search, .term-menu, .term-closed-banner, button, input")) return;
        if (window.getSelection()?.toString()) return;
        termRef.current?.focus();
      }}
    >
      <div className="terminal-surface">
        <div className="terminal-host" ref={hostRef} />
      </div>

      {searchOpen && (
        <div className="term-search" role="search">
          <Search size={14} />
          <input
            ref={searchInputRef}
            value={query}
            placeholder="在终端中查找…"
            spellCheck={false}
            aria-label="在终端中查找"
            onChange={(event) => {
              const value = event.target.value;
              setQuery(value);
              setMatchCount(null);
              runSearch(value, "next", true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                runSearch(query, event.shiftKey ? "prev" : "next", false);
              } else if (event.key === "Escape") {
                event.preventDefault();
                closeSearch();
              }
            }}
          />
          <span className="term-search-count">{resultLabel}</span>
          <button className="term-search-btn" title="上一个 (Shift+Enter)" onClick={() => runSearch(query, "prev", false)}>
            <ChevronUp size={15} />
          </button>
          <button className="term-search-btn" title="下一个 (Enter)" onClick={() => runSearch(query, "next", false)}>
            <ChevronDown size={15} />
          </button>
          <button className="term-search-btn" title="关闭 (Esc)" onClick={closeSearch}>
            <X size={14} />
          </button>
        </div>
      )}

      {closed && (
        <div className="term-closed-banner" role="status">
          <span className="closed-icon"><Unplug size={17} /></span>
          <div className="closed-text">
            <strong>会话已结束</strong>
            <span>{tab.exitReason || "连接已断开"}{tab.exitCode !== null && tab.exitCode !== undefined && !(tab.exitReason ?? "").includes("退出码") ? " · 退出码 " + tab.exitCode : ""}</span>
          </div>
          <div className="closed-actions">
            <button className="btn btn-primary btn-sm" onClick={() => onReconnect(tab)}>
              <RotateCcw size={13} /> 重新连接
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => onCloseTab(tab.key)}>关闭标签</button>
          </div>
        </div>
      )}

      {menu && (
        <div
          className="term-menu"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(event) => event.stopPropagation()}
          role="menu"
        >
          <button className="term-menu-item" disabled={!menu.hasSelection} onClick={() => menuAction("copy")} role="menuitem">
            <Copy size={14} /> <span>复制</span> <span className="term-menu-key">Ctrl+Shift+C</span>
          </button>
          <button className="term-menu-item" disabled={closed} onClick={() => menuAction("paste")} role="menuitem">
            <ClipboardPaste size={14} /> <span>粘贴</span> <span className="term-menu-key">Ctrl+Shift+V</span>
          </button>
          <div className="term-menu-sep" />
          <button className="term-menu-item" onClick={() => menuAction("selectAll")} role="menuitem">
            <ListChecks size={14} /> <span>全选</span>
          </button>
          <button className="term-menu-item" onClick={() => menuAction("clear")} role="menuitem">
            <Eraser size={14} /> <span>清空屏幕</span>
          </button>
          <div className="term-menu-sep" />
          <button className="term-menu-item" onClick={() => { setMenu(null); openSearch(); }} role="menuitem">
            <Check size={14} /> <span>查找</span> <span className="term-menu-key">Ctrl+Shift+F</span>
          </button>
        </div>
      )}
    </div>
  );
}