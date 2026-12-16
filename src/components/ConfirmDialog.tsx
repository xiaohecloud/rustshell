import type { ReactNode } from "react";
import { Modal } from "./Modal";

interface ConfirmDialogProps {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  icon?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, message, confirmLabel = "确定", cancelLabel = "取消", danger = false, icon, onConfirm, onCancel }: ConfirmDialogProps) {
  return (
    <Modal
      title={title}
      icon={icon}
      size="sm"
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onCancel}>{cancelLabel}</button>
          <button className={"btn " + (danger ? "btn-danger-solid" : "btn-primary")} onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    >
      <div className="confirm-message">{message}</div>
    </Modal>
  );
}
