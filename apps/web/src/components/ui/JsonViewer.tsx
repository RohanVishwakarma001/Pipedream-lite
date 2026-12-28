'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Collapse } from '@/components/motion-primitives';

export function JsonViewer({ data, depth = 0 }: { data: unknown; depth?: number }) {
  const [collapsed, setCollapsed] = useState(depth > 1);

  if (data === null || data === undefined) return <span className="text-faint">null</span>;
  if (typeof data === 'boolean')
    return <span className={data ? 'text-live-soft' : 'text-failed-soft'}>{String(data)}</span>;
  if (typeof data === 'number') return <span className="text-queued-soft">{data}</span>;
  if (typeof data === 'string')
    return <span className="break-all text-live-soft">&quot;{data}&quot;</span>;
  if (typeof data !== 'object') return <span className="text-muted">{String(data)}</span>;

  const isArray = Array.isArray(data);
  const entries = Object.entries(data as Record<string, unknown>);
  if (entries.length === 0) return <span className="text-faint">{isArray ? '[]' : '{}'}</span>;

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        aria-expanded={!collapsed}
        className="inline-flex items-center gap-1 rounded text-faint transition-colors duration-150 ease-swift hover:text-fg"
      >
        <ChevronRight
          className={cn(
            'h-3 w-3 transition-transform duration-200 ease-swift',
            !collapsed && 'rotate-90'
          )}
        />
        {isArray ? `[${entries.length}]` : collapsed ? '{…}' : '{'}
      </button>
      <Collapse open={!collapsed}>
        <div className="ml-1.5 space-y-0.5 border-l border-line pl-3 pt-0.5">
          {entries.map(([k, v]) => (
            <div key={k} className="flex gap-1.5">
              <span className="flex-shrink-0 text-muted">{isArray ? k : `"${k}"`}:</span>
              <JsonViewer data={v} depth={depth + 1} />
            </div>
          ))}
        </div>
      </Collapse>
    </div>
  );
}
