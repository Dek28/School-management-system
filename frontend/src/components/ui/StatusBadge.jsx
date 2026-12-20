import { CheckCircle2, Clock, MinusCircle, PauseCircle, XCircle } from 'lucide-react';

// Status is never shown by colour alone: every badge has an icon and a text label.
const TONES = {
  success: { cls: 'bg-success/10 text-success-ink', icon: CheckCircle2 },
  warning: { cls: 'bg-warning/10 text-warning-ink', icon: Clock },
  danger: { cls: 'bg-danger/10 text-danger-ink', icon: XCircle },
  neutral: { cls: 'bg-slate-100 text-muted', icon: MinusCircle },
  paused: { cls: 'bg-slate-100 text-muted', icon: PauseCircle },
};

const STATUS_TONE = {
  ACTIVE: ['success', 'Active'],
  INVITED: ['warning', 'Invited'],
  PENDING_SETUP: ['warning', 'Pending setup'],
  SUSPENDED: ['danger', 'Suspended'],
};

export function StatusBadge({ status, tone, label }) {
  const [t, l] = STATUS_TONE[status] ?? [tone ?? 'neutral', label ?? status];
  const { cls, icon: Icon } = TONES[tone ?? t];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${cls}`}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label ?? l}
    </span>
  );
}
