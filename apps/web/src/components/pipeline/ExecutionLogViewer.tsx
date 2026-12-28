'use client';

import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { cn, formatDuration } from '@/lib/utils';
import { PANEL } from '@/lib/motion';
import { Collapse, CopyButton } from '@/components/motion-primitives';
import { JsonViewer } from '@/components/ui/JsonViewer';
import { NodeGlyph } from '@/components/ui/Monogram';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { NodeExecution } from '@/types';

function Payload({ label, data }: { label: string; data: unknown }) {
  return (
    <div>
      <div className="flex h-7 items-center justify-between text-2xs text-faint">
        {label}
        <CopyButton text={JSON.stringify(data, null, 2) ?? 'null'} label={`Copy ${label.toLowerCase()}`} />
      </div>
      <div className="data overflow-x-auto rounded-lg border border-line bg-well p-2.5 text-2xs leading-5">
        <JsonViewer data={data} />
      </div>
    </div>
  );
}

function NodeExecutionRow({ exec }: { exec: NodeExecution }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0 }}
      transition={PANEL}
      className="border-b border-line last:border-b-0"
    >
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left transition-colors duration-150 ease-swift hover:bg-white/[0.03] focus-visible:-outline-offset-2"
      >
        <NodeGlyph type={exec.nodeType} hints={[exec.nodeName]} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{exec.nodeName}</span>
          {exec.durationMs != null && (
            <span className="data block text-2xs text-faint">
              {exec.durationMs === 0 ? '<1ms' : formatDuration(exec.durationMs)}
            </span>
          )}
        </span>
        <StatusBadge status={exec.status} />
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 flex-shrink-0 text-faint transition-transform duration-200 ease-swift',
            expanded && 'rotate-180'
          )}
        />
      </button>

      <Collapse open={expanded}>
        <div className="space-y-2 px-4 pb-4">
          {exec.error && (
            <div className="rounded-lg border border-failed/30 bg-failed/10 p-2.5">
              <div className="text-xs font-medium text-failed-soft">Error</div>
              <div className="mt-1 break-words font-mono text-2xs text-failed-soft">{exec.error}</div>
            </div>
          )}
          {exec.input !== undefined && <Payload label="Input" data={exec.input} />}
          {exec.output !== undefined && exec.output !== null && (
            <Payload label="Output" data={exec.output} />
          )}
        </div>
      </Collapse>
    </motion.li>
  );
}

interface Props {
  executions: NodeExecution[];
  liveStatuses?: Record<string, { status: string; data?: unknown }>;
}

export function ExecutionLogViewer({ executions, liveStatuses }: Props) {
  const merged = executions.map((e) => {
    const live = liveStatuses?.[e.nodeId];
    if (live) {
      return {
        ...e,
        status: live.status as NodeExecution['status'],
        output: (live.data as any)?.output ?? e.output,
      };
    }
    return e;
  });

  if (merged.length === 0) {
    return <p className="px-4 py-10 text-center text-sm text-muted">This run has no steps yet.</p>;
  }

  return (
    <ul>
      <AnimatePresence>
        {merged.map((exec) => (
          <NodeExecutionRow key={exec.id || exec.nodeId} exec={exec} />
        ))}
      </AnimatePresence>
    </ul>
  );
}
