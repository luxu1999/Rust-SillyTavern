import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import type { ToastKind } from '@/stores/m2Store';

export interface InlineFeedback {
  kind: ToastKind;
  text: string;
}

interface StatusBannerProps {
  feedback: InlineFeedback | null;
  onDismiss?: () => void;
}

export function StatusBanner({ feedback, onDismiss }: StatusBannerProps) {
  if (!feedback) return null;

  const styles =
    feedback.kind === 'success'
      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
      : feedback.kind === 'error'
        ? 'border-red-500/50 bg-red-500/15 text-red-200'
        : 'border-sky-400/50 bg-sky-500/15 text-sky-200';

  const Icon =
    feedback.kind === 'success'
      ? CheckCircle2
      : feedback.kind === 'error'
        ? AlertCircle
        : Info;

  return (
    <div
      role="status"
      className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${styles}`}
    >
      <div className="flex min-w-0 items-start gap-1.5">
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="break-words">{feedback.text}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded p-0.5 opacity-75 hover:bg-white/10 hover:opacity-100"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
