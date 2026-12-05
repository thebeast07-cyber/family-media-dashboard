import { useEffect } from 'react';
import { X } from 'lucide-react';

export interface ToastState {
  id: number;
  message: string;
  tone?: 'info' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastProps {
  toast: ToastState | null;
  onDismiss: () => void;
  /** Lift the toast above a bottom bar. */
  raised?: boolean;
}

export function Toast({ toast, onDismiss, raised = false }: ToastProps) {
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(onDismiss, toast.onAction ? 9000 : 5000);
    return () => window.clearTimeout(t);
  }, [toast, onDismiss]);

  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-1.5rem)] max-w-md ${
        raised ? 'bottom-24' : 'bottom-4'
      }`}
    >
      <div
        className={`flex items-center gap-3 rounded-md px-3.5 py-2.5 text-sm shadow-[0_6px_24px_-8px_rgba(27,36,56,0.45)] ${
          toast.tone === 'error' ? 'bg-clay text-paper' : 'bg-ink text-paper'
        }`}
      >
        <p className="flex-1 min-w-0">{toast.message}</p>
        {toast.onAction && toast.actionLabel && (
          <button
            type="button"
            onClick={() => {
              toast.onAction?.();
              onDismiss();
            }}
            className="shrink-0 font-semibold text-lamp underline underline-offset-2 hover:text-paper"
          >
            {toast.actionLabel}
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup"
          className="shrink-0 p-1 -mr-1 text-paper/70 hover:text-paper"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
