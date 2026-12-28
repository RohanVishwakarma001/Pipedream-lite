import { cn } from '@/lib/utils';

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('h-6 w-6 flex-shrink-0', className)}>
      <rect width="32" height="32" rx="8" fill="#FAFAFA" />
      <path
        d="M9 10h4c5 0 5 12 10 12"
        fill="none"
        stroke="#09090B"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx="9" cy="10" r="3" fill="#09090B" />
      <circle cx="23" cy="22" r="3" fill="#10B981" />
    </svg>
  );
}
