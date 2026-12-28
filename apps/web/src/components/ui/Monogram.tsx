import { cn } from '@/lib/utils';
import { detectBrand, NODE_META } from '@/lib/node-meta';

/** Square tile for a node: a service's two letters if we recognise it, else the node type's icon. */
export function NodeGlyph({
  type,
  hints = [],
  className,
}: {
  type: string;
  hints?: unknown[];
  className?: string;
}) {
  const meta = NODE_META[type] ?? NODE_META.log;
  const brand = detectBrand(...hints);
  const Icon = meta.icon;
  const tint = brand?.tint ?? meta.tint;

  return (
    <span
      aria-hidden
      title={brand?.name}
      style={{ color: tint }}
      className={cn(
        'inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md border border-line bg-raised shadow-highlight',
        className
      )}
    >
      {brand ? (
        <span className="font-mono text-2xs font-semibold leading-none">{brand.mono}</span>
      ) : (
        <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
      )}
    </span>
  );
}
