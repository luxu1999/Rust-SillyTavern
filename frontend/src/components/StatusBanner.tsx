import { CheckCircle2, AlertCircle, Info, X, Copy } from 'lucide-react';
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

  const Icon =
    feedback.kind === 'success'
      ? CheckCircle2
      : feedback.kind === 'error'
        ? AlertCircle
        : Info;

  return (
    <div
      role={feedback.kind === 'error' ? 'alert' : 'status'}
      data-kind={feedback.kind}
      className="rst-alert-banner flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed shadow-md"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="max-h-36 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-all font-medium">
          {feedback.text}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {feedback.kind === 'error' && (
          <button
            type="button"
            onClick={() => void navigator.clipboard?.writeText(feedback.text)}
            title="Copy"
            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] hover:bg-white/15"
          >
            <Copy className="h-3 w-3" />
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="shrink-0 rounded p-0.5 opacity-85 hover:bg-white/15 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
