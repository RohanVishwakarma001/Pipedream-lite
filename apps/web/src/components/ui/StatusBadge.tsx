import { Check, Clock, SkipForward, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PulseDot } from '@/components/motion-primitives';

const STATUS: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
  RUNNING: {
    label: 'Running',
    cls: 'border-live/40 bg-live/10 text-live-soft',
    icon: <PulseDot className="mx-0.5 h-1.5 w-1.5 [&>span]:h-1.5 [&>span]:w-1.5" />,
  },
  SUCCESS: {
    label: 'Success',
    cls: 'border-line bg-white/[0.04] text-fg',
    icon: <Check className="h-3 w-3 text-live" strokeWidth={2.75} />,
  },
  FAILED: {
    label: 'Failed',
    cls: 'border-failed/35 bg-failed/10 text-failed-soft',
    icon: <X className="h-3 w-3" strokeWidth={2.75} />,
  },
  PENDING: {
    label: 'Queued',
    cls: 'border-queued/35 bg-queued/10 text-queued-soft',
    icon: <Clock className="h-3 w-3" />,
  },
  SKIPPED: {
    label: 'Skipped',
    cls: 'border-dashed border-line-strong text-faint',
    icon: <SkipForward className="h-3 w-3" />,
  },
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const cfg = STATUS[status] ?? { ...STATUS.PENDING, label: status };
  return (
    <span
      className={cn(
        'inline-flex h-5 flex-shrink-0 items-center gap-1 rounded-md border px-1.5 text-2xs font-medium',
        cfg.cls,
        className
      )}
    >
      {cfg.icon}
      {cfg.label}
    </span>
  );
}

/** Whether a pipeline's webhook is listening. */
export function DeployBadge({ live }: { live: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 flex-shrink-0 items-center gap-1.5 rounded-md border px-1.5 text-2xs font-medium',
        live ? 'border-live/40 bg-live/10 text-live-soft' : 'border-line bg-white/[0.03] text-faint'
      )}
    >
      {live && <PulseDot className="h-1.5 w-1.5 [&>span]:h-1.5 [&>span]:w-1.5" />}
      {live ? 'Live' : 'Draft'}
    </span>
  );
}

/** Marks a figure the API doesn't provide yet. Never show an invented number without it. */
export function SampleTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 flex-shrink-0 items-center rounded-md border border-dashed border-line-strong px-1.5 text-2xs text-faint',
        className
      )}
    >
      Sample data
    </span>
  );
}
