import { CheckCircle, XCircle, Info, X } from "lucide-react";
import type { ToastItem } from "../types";

export function Toasts({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={"toast toast-" + toast.kind}>
          <span className="toast-icon">
            {toast.kind === "success" ? <CheckCircle size={16} /> : toast.kind === "error" ? <XCircle size={16} /> : <Info size={16} />}
          </span>
          <span className="toast-text">{toast.message}</span>
          <button className="toast-close" onClick={() => onDismiss(toast.id)} aria-label="关闭通知">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
