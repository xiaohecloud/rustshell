import { useEffect, useMemo, useRef, useState } from "react";
import { FileCode, Save, XCircle } from "lucide-react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import {
  copyLineDown,
  defaultKeymap,
  deleteLine,
  history,
  historyKeymap,
  indentWithTab,
  moveLineDown,
  moveLineUp,
  redo,
  toggleComment,
} from "@codemirror/commands";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { tags as t } from "@lezer/highlight";
import type { Backend } from "../lib/backend";
import { asBackendError } from "../lib/backend";
import type { SftpTextFile, SftpWriteResult } from "../types";
import { formatBytes, fileName } from "../lib/utils";
import { detectLanguageFromFileName, EDITOR_LANGUAGES, languageExtension, languageLabel } from "../lib/editorLanguages";
import { Modal } from "./Modal";
import { ConfirmDialog } from "./ConfirmDialog";

type Eol = "lf" | "crlf" | "cr";

interface CodeEditorDialogProps {
  backend: Backend;
  sessionId: string;
  file: SftpTextFile;
  onClose: () => void;
  onSaved: (result: SftpWriteResult) => void;
  onNotify: (kind: "success" | "error" | "info", message: string) => void;
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function detectEol(value: string): Eol {
  if (value.includes("\r\n")) return "crlf";
  if (value.includes("\r")) return "cr";
  return "lf";
}

function applyEol(value: string, eol: Eol): string {
  const normalized = normalizeNewlines(value);
  if (eol === "crlf") return normalized.replace(/\n/g, "\r\n");
  if (eol === "cr") return normalized.replace(/\n/g, "\r");
  return normalized;
}

function encodingLabel(encoding: string): string {
  switch (encoding) {
    case "utf-8-bom":
      return "UTF-8 BOM";
    case "utf-16le":
      return "UTF-16 LE";
    case "utf-16be":
      return "UTF-16 BE";
    default:
      return "UTF-8";
  }
}

const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "transparent",
    color: "var(--text)",
    fontSize: "13px",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.55",
    overflow: "auto",
  },
  ".cm-content": {
    caretColor: "var(--accent)",
    padding: "10px 0",
  },
  ".cm-line": {
    padding: "0 12px",
  },
  ".cm-gutters": {
    backgroundColor: "var(--bg-sidebar)",
    color: "var(--text-muted)",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--bg-hover)",
    color: "var(--text)",
  },
  ".cm-activeLine": {
    backgroundColor: "var(--bg-hover)",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "var(--bg-active)",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--accent)",
  },
  ".cm-searchMatch": {
    backgroundColor: "var(--warning-soft)",
    outline: "1px solid var(--warning)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "var(--accent-soft)",
  },
  ".cm-panels": {
    backgroundColor: "var(--bg-sidebar)",
    color: "var(--text)",
    borderTop: "1px solid var(--border)",
  },
  ".cm-panels.cm-panels-top": {
    borderBottom: "1px solid var(--border)",
  },
  ".cm-search": {
    fontFamily: "var(--font-ui)",
    fontSize: "12px",
    padding: "6px 8px",
    display: "flex",
    flexWrap: "wrap",
    gap: "6px",
    alignItems: "center",
  },
  ".cm-search label": {
    fontSize: "11px",
    color: "var(--text-muted)",
  },
  ".cm-textfield": {
    backgroundColor: "var(--bg-input)",
    color: "var(--text)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    padding: "3px 7px",
    outline: "none",
  },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "var(--bg-hover-strong)",
    color: "var(--text)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    padding: "3px 8px",
  },
  ".cm-button:hover": {
    backgroundColor: "var(--bg-active)",
  },
});

const editorHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword], color: "var(--syn-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--syn-string)" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--syn-number)" },
  { tag: [t.variableName, t.propertyName], color: "var(--syn-variable)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--syn-type)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.variableName)], color: "var(--syn-function)" },
  { tag: [t.tagName, t.angleBracket], color: "var(--syn-tag)" },
  { tag: [t.attributeName, t.attributeValue], color: "var(--syn-attribute)" },
  { tag: [t.operator, t.punctuation, t.bracket], color: "var(--syn-punct)" },
  { tag: [t.meta, t.processingInstruction], color: "var(--syn-meta)" },
]);

export function CodeEditorDialog({ backend, sessionId, file, onClose, onSaved, onNotify }: CodeEditorDialogProps) {
  const initialDocRef = useRef(normalizeNewlines(file.content));
  const initialEol = detectEol(file.content);
  const detectedLanguage = useMemo(() => detectLanguageFromFileName(fileName(file.path)), [file.path]);
  const [languageChoice, setLanguageChoice] = useState("auto");
  const activeLanguage = languageChoice === "auto" ? detectedLanguage : languageChoice;
  const [eol, setEol] = useState<Eol>(initialEol);
  const [wordWrap, setWordWrap] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [fileSize, setFileSize] = useState(file.size);
  const [error, setError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [gotoValue, setGotoValue] = useState("");
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [lineCount, setLineCount] = useState(initialDocRef.current.split("\n").length);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const saveRef = useRef<() => void>(() => undefined);
  const languageCompartment = useRef(new Compartment()).current;
  const wrapCompartment = useRef(new Compartment()).current;
  const wordWrapRef = useRef(false);
  wordWrapRef.current = wordWrap;

  const save = async () => {
    const view = viewRef.current;
    if (!view || saving) return;
    const normalized = view.state.doc.toString();
    const content = applyEol(normalized, eol);
    setSaving(true);
    setError(null);
    try {
      const result = await backend.sftpWriteText(sessionId, file.path, content, file.encoding);
      initialDocRef.current = normalized;
      setDirty(false);
      setSavedAt(Date.now());
      setFileSize(result.bytes);
      onNotify("success", "已保存 " + fileName(file.path) + "（" + formatBytes(result.bytes) + "）");
      onSaved(result);
    } catch (err) {
      const message = asBackendError(err).message;
      setError(message);
      onNotify("error", "保存失败：" + message);
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = save;

  const requestClose = () => {
    if (saving) return;
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (!hostRef.current) return;
    const state = EditorState.create({
      doc: initialDocRef.current,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        syntaxHighlighting(editorHighlight),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        editorTheme,
        languageCompartment.of(languageExtension(activeLanguage)),
        wrapCompartment.of(wordWrapRef.current ? EditorView.lineWrapping : []),
        keymap.of([
          { key: "Mod-s", run: () => { saveRef.current(); return true; } },
          { key: "Mod-g", run: () => { setGotoOpen(true); return true; } },
          { key: "Mod-h", run: openSearchPanel },
          { key: "Mod-d", run: (view) => copyLineDown(view) },
          { key: "Mod-Shift-k", run: (view) => deleteLine(view) },
          { key: "Alt-ArrowUp", run: (view) => moveLineUp(view) },
          { key: "Alt-ArrowDown", run: (view) => moveLineDown(view) },
          { key: "Ctrl-Shift-ArrowUp", run: (view) => moveLineUp(view) },
          { key: "Ctrl-Shift-ArrowDown", run: (view) => moveLineDown(view) },
          { key: "Mod-/", run: (view) => toggleComment(view) },
          { key: "Mod-y", run: (view) => redo(view) },
          { key: "Mod-Shift-z", run: (view) => redo(view) },
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            setDirty(update.state.doc.toString() !== initialDocRef.current);
            setLineCount(update.state.doc.lines);
          }
          if (update.docChanged || update.selectionSet) {
            const head = update.state.selection.main.head;
            const line = update.state.doc.lineAt(head);
            setCursor({ line: line.number, col: head - line.from + 1 });
          }
        }),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    view.focus();
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [languageCompartment, wrapCompartment]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: languageCompartment.reconfigure(languageExtension(activeLanguage) as Extension),
    });
  }, [activeLanguage, languageCompartment]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: wrapCompartment.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap, wrapCompartment]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        event.stopPropagation();
        void saveRef.current();
      } else if (key === "g") {
        event.preventDefault();
        event.stopPropagation();
        setGotoOpen(true);
      } else if (key === "f" || key === "h") {
        const view = viewRef.current;
        if (view) {
          event.preventDefault();
          event.stopPropagation();
          view.focus();
          openSearchPanel(view);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (!gotoOpen) return;
    const input = document.getElementById("editor-goto-input") as HTMLInputElement | null;
    input?.focus();
    input?.select();
  }, [gotoOpen]);

  const jumpToLine = () => {
    const view = viewRef.current;
    if (!view) return;
    const parsed = Number(gotoValue);
    if (!Number.isInteger(parsed) || parsed < 1) {
      setError("请输入有效的行号");
      return;
    }
    const target = Math.min(Math.max(1, parsed), view.state.doc.lines);
    const line = view.state.doc.line(target);
    view.dispatch({
      selection: { anchor: line.from },
      scrollIntoView: true,
    });
    view.focus();
    setGotoOpen(false);
    setGotoValue("");
    setError(null);
  };

  const detectedLabel = languageLabel(detectedLanguage);

  return (
    <>
      <Modal
        title={<span className="editor-modal-title">{fileName(file.path)}{dirty && <span className="editor-modal-dirty" title="未保存">●</span>}</span>}
        subtitle={file.path + " · " + encodingLabel(file.encoding)}
        icon={<FileCode size={19} />}
        size="lg"
        className="editor-modal"
        onClose={requestClose}
        dismissable={!saving}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={requestClose} disabled={saving}>关闭</button>
            <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}>
              <Save size={14} /> {saving ? "保存中…" : "保存 (Ctrl+S)"}
            </button>
          </>
        }
      >
        <div className="editor-shell">
          <div className="editor-toolbar">
            <label className="editor-toolbar-field">
              语言
              <select value={languageChoice} onChange={(event) => setLanguageChoice(event.target.value)}>
                <option value="auto">自动（{detectedLabel}）</option>
                {EDITOR_LANGUAGES.map((language) => (
                  <option key={language.id} value={language.id}>{language.label}</option>
                ))}
              </select>
            </label>
            <label className="editor-toolbar-field">
              换行符
              <select value={eol} onChange={(event) => setEol(event.target.value as Eol)}>
                <option value="lf">LF (Unix)</option>
                <option value="crlf">CRLF (Windows)</option>
                <option value="cr">CR (Mac)</option>
              </select>
            </label>
            <label className="editor-toolbar-check">
              <input type="checkbox" checked={wordWrap} onChange={(event) => setWordWrap(event.target.checked)} /> 自动换行
            </label>
            <span className="editor-toolbar-spacer" />
            <span className="editor-toolbar-encoding">{encodingLabel(file.encoding)}</span>
            {gotoOpen ? (
              <form
                className="editor-goto"
                onSubmit={(event) => {
                  event.preventDefault();
                  jumpToLine();
                }}
              >
                <input
                  id="editor-goto-input"
                  value={gotoValue}
                  onChange={(event) => setGotoValue(event.target.value)}
                  placeholder="行号"
                  inputMode="numeric"
                />
                <button type="submit" className="btn btn-secondary btn-sm">跳转</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setGotoOpen(false)}>取消</button>
              </form>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setGotoOpen(true)} title="跳转到行 (Ctrl+G)">跳转行</button>
            )}
          </div>
          <div className="editor-hint">
            Ctrl+S 保存 · Ctrl+F 查找 · Ctrl+H 替换 · Ctrl+G 跳转行 · Ctrl+/ 注释/取消注释 · Ctrl+D 复制当前行 · Alt+↑/↓ 或 Ctrl+Shift+↑/↓ 移动行
          </div>
          {error && (
            <div className="editor-error-banner" role="alert">
              <XCircle size={14} />
              <span>{error}</span>
            </div>
          )}
          <div className="editor-host" ref={hostRef} />
          <div className="editor-statusbar">
            <span>行 {cursor.line}，列 {cursor.col}</span>
            <span>共 {lineCount} 行</span>
            <span>{dirty ? "未保存" : saving ? "保存中…" : savedAt ? "已保存" : "已载入"}</span>
            <span className="editor-statusbar-spacer" />
            <span>{formatBytes(fileSize)}</span>
          </div>
        </div>
      </Modal>
      {discardOpen && (
        <ConfirmDialog
          title="放弃未保存的修改？"
          icon={<FileCode size={18} />}
          danger
          message={"文件 " + file.path + " 有未保存的修改，关闭后这些修改将丢失。"}
          confirmLabel="放弃修改"
          cancelLabel="继续编辑"
          onConfirm={() => {
            setDiscardOpen(false);
            onClose();
          }}
          onCancel={() => setDiscardOpen(false)}
        />
      )}
    </>
  );
}
