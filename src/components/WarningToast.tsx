import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { LeaveBalanceSeverity } from '../lib/leaveBalance';

interface WarningToastProps {
  open: boolean;
  severity: LeaveBalanceSeverity;
  title: string;
  message: string;
  onClose: () => void;
}

export const WarningToast: React.FC<WarningToastProps> = ({
  open,
  severity,
  title,
  message,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      onClose();
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [open, title, message, onClose]);

  if (!open || severity === 'none') return null;

  const isCritical = severity === 'critical';

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed top-20 right-4 z-50 w-[calc(100vw-2rem)] max-w-md"
    >
      <div
        className={`rounded-xl border p-4 shadow-lg backdrop-blur-md flex items-start gap-3 transition-all ${
          isCritical
            ? 'bg-rose-50/95 dark:bg-rose-950/95 border-rose-300 dark:border-rose-700 text-rose-950 dark:text-rose-100'
            : 'bg-amber-50/95 dark:bg-amber-950/95 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100'
        }`}
      >
        <AlertTriangle
          className={`w-5 h-5 shrink-0 mt-0.5 ${
            isCritical ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
          }`}
          aria-hidden="true"
        />
        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold">Warning · คำเตือน</span>
            <span aria-hidden="true">-</span>
            <p className="text-xs font-semibold truncate">{title}</p>
          </div>
          <p className="text-xs leading-relaxed opacity-90">{message}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="ปิดการแจ้งเตือน"
          className="p-1 rounded-lg opacity-70 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
