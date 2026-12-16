import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Modal } from "./Modal";

interface PromptDialogProps {
  title: string;
  label: string;
  hint?: ReactNode;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  icon?: ReactNode;
  selectStem?: boolean;
  validate?: (value: string) => string | null;
  onSubmit: (value: string) => void | Promise<void>;
  onCancel: () => void;
}

export function PromptDialog({ title, label, hint, initialValue = "", placeholder, confirmLabel = "确定", icon, selectStem = false, validate, onSubmit, onCancel }: PromptDialogProps) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    if (selectStem && initialValue) {
      const dot = initialValue.lastIndexOf(".");
      if (dot > 0) el.setSelectionRange(0, dot);
      else el.select();
    } else {
      el.select();
    }
  }, [initialValue, selectStem]);

  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed) {
      setError("内容不能为空");
      return;
    }
    const problem = validate?.(trimmed) ?? null;
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      await onSubmit(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      icon={icon}
      size="sm"
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onCancel} disabled={busy}>取消</button>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            {busy ? "处理中…" : confirmLabel}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label" htmlFor={inputId}>{label}</label>
        <input
          id={inputId}
          ref={inputRef}
          className="input"
          value={value}
          placeholder={placeholder}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
        />
        {error ? <div className="field-error">{error}</div> : hint ? <div className="field-hint">{hint}</div> : null}
      </div>
    </Modal>
  );
}
