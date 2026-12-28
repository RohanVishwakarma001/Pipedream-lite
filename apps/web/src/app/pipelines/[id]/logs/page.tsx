'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowLeft, Loader2, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDuration, formatDate } from '@/lib/utils';
import { Button, SlidingPill } from '@/components/motion-primitives';
import { ExecutionLogViewer } from '@/components/pipeline/ExecutionLogViewer';
import { JsonViewer } from '@/components/ui/JsonViewer';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { PipelineRun } from '@/types';

function LoadError({ what, error, onRetry }: { what: string; error: Error; onRetry: () => void }) {
  return (
    <div role="alert" className="px-4 py-12 text-center text-sm">
      <p>Couldn’t load {what}</p>
      <p className="mt-1 text-muted">{error.message}</p>
      <Button onClick={onRetry} className="mt-4">
        Try again
      </Button>
    </div>
  );
}

export default function PipelineLogsPage() {
  const params = useParams();
  const id = params.id as string;
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const { data: pipeline } = useSWR(`pipeline-${id}`, () => api.pipelines.get(id));
  const { data: runsData, error: runsError, mutate: mutateRuns } = useSWR(
    `runs-${id}-${page}`,
    () => api.pipelines.runs(id, page),
    { refreshInterval: 5000 }
  );

  const { data: selectedRun, error: runError, mutate: mutateRun } = useSWR(
    selectedRunId ? `run-${selectedRunId}` : null,
    () => selectedRunId ? api.pipelines.run(id, selectedRunId) : null,
    { refreshInterval: (run) => (run?.status === 'RUNNING' ? 2000 : 0) }
  );

  const { data: stats, mutate: mutateStats } = useSWR(`stats-${id}`, () => api.pipelines.stats(id));

  // SWR keeps the same object while nothing has changed, so this runs only when a run did.
  const lastRuns = useRef(runsData);
  useEffect(() => {
    if (lastRuns.current && lastRuns.current !== runsData) void mutateStats();
    lastRuns.current = runsData;
  }, [runsData, mutateStats]);

  const refresh = () => {
    void mutateRuns();
    void mutateStats();
    if (selectedRunId) void mutateRun();
  };

  return (
    <div className="flex flex-col md:h-[calc(100dvh-3rem)] md:overflow-hidden">
      {/* Header */}
      <div className="flex flex-shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-3 py-2">
        <Link
          href={`/pipelines/${id}`}
          aria-label="Back to the editor"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors duration-150 ease-swift hover:bg-white/[0.06] hover:text-fg"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0 flex-1 basis-40">
          <h1 className="truncate text-sm font-semibold tracking-[-0.01em]">{pipeline?.name ?? 'Run history'}</h1>
          <div className="text-2xs text-faint">Run history</div>
        </div>
        {stats && (
          <dl className="flex items-center gap-4 text-xs text-faint">
            <div><span className="data text-fg">{stats.total}</span> runs</div>
            <div><span className="data text-fg">{stats.successRate}%</span> succeeded</div>
            <div><span className="data text-fg">{formatDuration(stats.avgDurationMs)}</span> average</div>
          </dl>
        )}
        <Button variant="ghost" size="icon" aria-label="Refresh runs" onClick={refresh}>
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Run list */}
        <div className="flex max-h-72 flex-shrink-0 flex-col border-b border-line bg-surface md:max-h-none md:w-80 md:border-b-0 md:border-r">
          <div className="flex-1 overflow-y-auto p-1.5">
            {!runsData && runsError && <LoadError what="the runs" error={runsError} onRetry={() => mutateRuns()} />}
            {!runsData && !runsError && (
              <div role="status" aria-label="Loading runs">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="flex h-10 items-center gap-2.5 px-2.5">
                    <div className="h-4 w-16 animate-pulse rounded bg-white/[0.06]" />
                    <div className="h-3 flex-1 animate-pulse rounded bg-white/[0.04]" />
                  </div>
                ))}
              </div>
            )}
            {runsData?.runs?.length === 0 && (
              <p className="px-4 py-12 text-center text-sm text-muted">
                No runs yet. Deploy the pipeline, then call its webhook.
              </p>
            )}
            {runsData?.runs?.map((run: PipelineRun) => (
              <button
                key={run.id}
                type="button"
                aria-pressed={selectedRunId === run.id}
                onClick={() => setSelectedRunId(run.id)}
                className="relative flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left transition-colors duration-150 ease-swift hover:bg-white/[0.04]"
              >
                {selectedRunId === run.id && <SlidingPill id="history-run" />}
                <StatusBadge status={run.status} className="relative" />
                <span className="data relative min-w-0 flex-1 truncate text-xs text-muted">{formatDate(run.startedAt)}</span>
                {run.durationMs != null && (
                  <span className="data relative text-xs text-faint">{formatDuration(run.durationMs)}</span>
                )}
              </button>
            ))}
          </div>

          {/* Pagination */}
          {runsData && runsData.pages > 1 && (
            <div className="flex items-center justify-between border-t border-line p-2">
              <Button variant="ghost" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
                Newer
              </Button>
              <span className="data text-xs text-faint">
                {page} / {runsData.pages}
              </span>
              <Button
                variant="ghost"
                onClick={() => setPage((p) => Math.min(runsData.pages, p + 1))}
                disabled={page >= runsData.pages}
              >
                Older
              </Button>
            </div>
          )}
        </div>

        {/* Run detail */}
        <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {!selectedRunId && (
            <p className="flex h-full min-h-40 items-center justify-center text-center text-sm text-muted">
              Pick a run to see what went in and out of each step.
            </p>
          )}

          {selectedRunId && !selectedRun && runError && (
            <LoadError what="this run" error={runError} onRetry={() => mutateRun()} />
          )}

          {selectedRunId && !selectedRun && !runError && (
            <div className="flex h-full min-h-40 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-faint" />
            </div>
          )}

          {selectedRun && (
            <div className="max-w-2xl space-y-6">
              <div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <StatusBadge status={selectedRun.status} />
                  <span className="data text-muted">{formatDate(selectedRun.startedAt)}</span>
                  <span className="data text-muted">{selectedRun.trigger?.method}</span>
                  {selectedRun.durationMs != null && (
                    <span className="data text-muted">{formatDuration(selectedRun.durationMs)}</span>
                  )}
                </div>
                {selectedRun.error && (
                  <p className="mt-3 break-words rounded-lg border border-failed/30 bg-failed/10 p-3 font-mono text-xs text-failed-soft">
                    {selectedRun.error}
                  </p>
                )}
              </div>

              <section>
                <h2 className="mb-2 text-sm font-medium tracking-normal text-muted">Trigger payload</h2>
                <div className="data overflow-x-auto rounded-lg border border-line bg-well p-3 text-xs leading-5">
                  <JsonViewer data={selectedRun.trigger} />
                </div>
              </section>

              <section>
                <h2 className="mb-2 text-sm font-medium tracking-normal text-muted">
                  Steps <span className="data text-faint">{selectedRun.executions?.length ?? 0}</span>
                </h2>
                <div className="panel overflow-hidden">
                  <ExecutionLogViewer key={selectedRun.id} executions={selectedRun.executions || []} />
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
