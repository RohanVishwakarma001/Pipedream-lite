'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, ChevronDown } from 'lucide-react';
import type { Pipeline } from '@/types';
import { cn, formatDuration, timeAgo } from '@/lib/utils';
import { PANEL } from '@/lib/motion';
import { Collapse, PulseDot } from '@/components/motion-primitives';
import { JsonViewer } from '@/components/ui/JsonViewer';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface Entry {
  key: string;
  pipelineId: string;
  name: string;
  run: NonNullable<Pipeline['lastRun']>;
}

const MAX_ROWS = 8;

/**
 * Built from each pipeline's `lastRun`, which the page already polls. Runs seen earlier
 * stay in the list, so it grows into a stream while the page is open.
 */
export function ActivityStream({ pipelines }: { pipelines: Pipeline[] }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    setEntries((prev) => {
      const byKey = new Map(prev.map((e) => [e.key, e]));
      for (const p of pipelines) {
        if (!p.lastRun) continue;
        const key = `${p.id}-${p.lastRun.startedAt}`;
        byKey.set(key, { key, pipelineId: p.id, name: p.name, run: p.lastRun });
      }
      const ids = new Set(pipelines.map((p) => p.id));
      return Array.from(byKey.values())
        .filter((e) => ids.has(e.pipelineId))
        .sort((a, b) => +new Date(b.run.startedAt) - +new Date(a.run.startedAt))
        .slice(0, MAX_ROWS);
    });
  }, [pipelines]);

  const listening = pipelines.some((p) => p.isDeployed);

  return (
    <section aria-labelledby="activity-title" className="panel overflow-hidden">
      <div className="flex h-11 items-center justify-between border-b border-line px-4">
        <h2 id="activity-title" className="text-sm font-medium tracking-normal">
          Latest runs
        </h2>
        {listening && (
          <span className="flex items-center gap-2 text-xs text-live-soft">
            <PulseDot />
            Listening
          </span>
        )}
      </div>

      {entries.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted">
          Runs show up here as soon as a webhook fires.
        </p>
      ) : (
        <ul>
          <AnimatePresence initial={false}>
            {entries.map((e) => {
              const expanded = open === e.key;
              return (
                <motion.li
                  key={e.key}
                  layout="position"
                  initial={{ opacity: 0, x: 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0 }}
                  transition={PANEL}
                  className="border-b border-line last:border-b-0"
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : e.key)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-150 ease-swift hover:bg-white/[0.03] focus-visible:-outline-offset-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{e.name}</span>
                      <span className="data mt-0.5 block text-2xs text-faint">
                        {timeAgo(e.run.startedAt)}
                        {e.run.durationMs != null && ` · ${formatDuration(e.run.durationMs)}`}
                      </span>
                    </span>
                    <StatusBadge status={e.run.status} />
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 flex-shrink-0 text-faint transition-transform duration-200 ease-swift',
                        expanded && 'rotate-180'
                      )}
                    />
                  </button>
                  <Collapse open={expanded}>
                    <div className="px-4 pb-3">
                      <div className="data overflow-x-auto rounded-lg border border-line bg-well p-3 text-2xs leading-5">
                        <JsonViewer data={{ pipelineId: e.pipelineId, ...e.run }} />
                      </div>
                      <Link
                        href={`/pipelines/${e.pipelineId}`}
                        className="mt-2 inline-flex items-center gap-1 rounded text-xs text-muted transition-colors duration-150 ease-swift hover:text-fg"
                      >
                        Open pipeline
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </Collapse>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}
