import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Lock, KeyRound } from "lucide-react";
import type { SecretPromptOptions } from "../types";
import { Modal } from "./Modal";

interface SecretDialogProps extends SecretPromptOptions {
  busy?: boolean;
  onSubmit: (secret: string, remember: boolean) => void;
  onCancel: () => void;
}

export function SecretDialog({ title, message, label, placeholder, allowRemember, defaultRemember = true, error, isPassphrase, busy, onSubmit, onCancel }: SecretDialogProps) {
  const [value, setValue] = useState("");
  const [remember, setRemember] = useState(allowRemember && defaultRemember);
  const [visible, setVisible] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (error) setLocalError(error);
  }, [error]);

  const submit = () => {
    if (!value) {
      setLocalError(isPassphrase ? "请输入私钥口令" : "请输入登录密码");
      inputRef.current?.focus();
      return;
    }
    setLocalError(null);
    onSubmit(value, remember);
  };

  const shownError = localError ?? error ?? null;

  return (
    <Modal
      title={title}
      subtitle={message}
      icon={isPassphrase ? <KeyRound size={19} /> : <Lock size={19} />}
      size="sm"
      dismissable={!busy}
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onCancel} disabled={busy}>取消</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? "正在验证…" : "连接"}
          </button>
        </>
      }
    >
      <div className="secret-body">
        <div className="field">
          <label className="field-label">{label}</label>
          <div className="input-wrap">
            <input
              ref={inputRef}
              className="input"
              type={visible ? "text" : "password"}
              value={value}
              placeholder={placeholder}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setValue(event.target.value);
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
              className="input-action"
              type="button"
              title={visible ? "隐藏" : "显示"}
              onClick={() => setVisible((v) => !v)}
              tabIndex={-1}
            >
              {visible ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        </div>
        {shownError && (
          <div className="form-error-banner" role="alert">
            {shownError}
          </div>
        )}
        {allowRemember && (
          <label className="checkbox">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            <span>记住{isPassphrase ? "口令" : "密码"}（使用 AES-256-GCM 加密保存在本机）</span>
          </label>
        )}
      </div>
    </Modal>
  );
}
