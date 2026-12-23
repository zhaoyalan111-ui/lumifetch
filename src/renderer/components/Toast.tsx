import React from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

export const ToastContainer: React.FC<{
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
      {toasts.map((t) => {
        const icon =
          t.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--success)' }} />
          ) : t.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" style={{ color: 'var(--danger)' }} />
          ) : (
            <Info className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
          );
        return (
          <div
            key={t.id}
            className="pointer-events-auto animate-lumi-in flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-[13px] select-text"
            style={{
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-strong)',
              boxShadow: 'var(--shadow-modal)',
              color: 'var(--text-primary)',
            }}
          >
            {icon}
            <span className="flex-1 leading-snug">{t.message}</span>
            <button
              onClick={() => onDismiss(t.id)}
              className="p-0.5 rounded hover:opacity-80 cursor-pointer"
              style={{ color: 'var(--text-tertiary)' }}
              aria-label="关闭提示"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
