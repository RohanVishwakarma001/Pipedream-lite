'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { AnimatePresence, motion } from 'framer-motion';
import { Plus, RotateCw } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { SPRING } from '@/lib/motion';
import { useDeletes } from '@/hooks/useDeletes';
import type { Pipeline } from '@/types';
import {
  Button,
  ButtonLink,
  Magnetic,
  SlidingPill,
  Stagger,
  StaggerItem,
} from '@/components/motion-primitives';
import { ActivityStream } from '@/components/dashboard/ActivityStream';
import { FlowHero } from '@/components/dashboard/FlowHero';
import { MetricsBento } from '@/components/dashboard/MetricsBento';
import { PipelineRow } from '@/components/dashboard/PipelineRow';
import { ConfirmDialog } from '@/components/ui/Modal';

const fetcher = () => api.pipelines.list();

const FILTERS: Array<{ id: string; label: string; match: (p: Pipeline) => boolean }> = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'live', label: 'Live', match: (p) => p.isDeployed },
  { id: 'draft', label: 'Drafts', match: (p) => !p.isDeployed },
  { id: 'failing', label: 'Failing', match: (p) => p.lastRun?.status === 'FAILED' },
];

function summary(pipelines?: Pipeline[]) {
  if (!pipelines) return 'Loading your pipelines.';
  if (pipelines.length === 0) return 'Start with a webhook, then add the steps that should follow it.';
  const live = pipelines.filter((p) => p.isDeployed).length;
  const failing = pipelines.filter((p) => p.lastRun?.status === 'FAILED').length;
  return [
    live === 0
      ? 'Nothing is deployed yet.'
      : `${live} of ${pipelines.length} ${live === 1 ? 'is' : 'are'} listening for webhooks.`,
    failing > 0 && `${failing} failed on the last run.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export default function PipelinesPage() {
  const { data, error, mutate } = useSWR<Pipeline[]>('pipelines', fetcher, {
    refreshInterval: 10000,
  });
  const { visible: pipelines, remove } = useDeletes(data, mutate, api.pipelines.delete);
  const [filter, setFilter] = useState('all');
  const [toDelete, setToDelete] = useState<Pipeline | null>(null);

  const [deleteError, setDeleteError] = useState('');

  const handleDelete = (target: Pipeline) => {
    setDeleteError('');
    remove(target.id).catch((e) => setDeleteError(`${target.name} wasn’t deleted. ${e?.message || 'Try again.'}`));
  };

  if (error && !pipelines) {
    return (
      <div className="flex min-h-[calc(100dvh-3rem)] items-center justify-center p-6">
        <div role="alert" className="max-w-sm text-center">
          <h1 className="text-lg font-semibold">Can’t reach the API</h1>
          <p className="mt-2 text-sm text-muted">
            The server isn’t answering. If you’re running locally, check that the API is up on its
            configured port.
          </p>
          <Button onClick={() => mutate()} className="mt-5">
            <RotateCw className="h-3.5 w-3.5" />
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const shown = pipelines?.filter(FILTERS.find((f) => f.id === filter)!.match) ?? [];

  return (
    <div className="relative">
      <div
        aria-hidden
        className="bg-hairline-grid pointer-events-none absolute inset-x-0 top-0 h-[560px] [mask-image:linear-gradient(to_bottom,#000_40%,transparent)]"
      />

      <div className="relative mx-auto max-w-[1160px] px-4 pb-20 sm:px-6">
        <Stagger className="grid items-center gap-10 py-10 sm:py-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)] lg:gap-14">
          <div>
            <StaggerItem>
              <h1 className="text-[40px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[52px]">
                {pipelines?.length === 0 ? 'Build your first pipeline' : 'Pipelines'}
              </h1>
            </StaggerItem>
            <StaggerItem>
              <p className="mt-4 max-w-[38ch] text-[15px] leading-6 text-muted">{summary(pipelines)}</p>
            </StaggerItem>
            <StaggerItem className="mt-7">
              <Magnetic>
                <ButtonLink href="/pipelines/new" variant="primary" size="md">
                  <Plus className="h-4 w-4" />
                  New pipeline
                </ButtonLink>
              </Magnetic>
            </StaggerItem>
          </div>
          <StaggerItem>
            <FlowHero />
          </StaggerItem>
        </Stagger>

        {error && (
          <p role="status" className="mb-3 rounded-lg border border-queued/30 bg-queued/10 px-3 py-2 text-sm text-queued-soft">
            The API stopped answering, so this may be out of date. Retrying.
          </p>
        )}

        {deleteError && (
          <p role="alert" className="mb-3 rounded-lg border border-failed/30 bg-failed/10 px-3 py-2 text-sm text-failed-soft">
            {deleteError}
          </p>
        )}

        {/* `data` still has a pipeline whose delete may fail, so its runs aren't lost from the stream. */}
        {data?.length !== 0 && (
          <div className="flex flex-col gap-10">
            {/* On small screens the list comes first. */}
            <div className="order-2 lg:order-1">
              <MetricsBento pipelines={pipelines} />
            </div>

            <div className="order-1 grid items-start gap-8 lg:order-2 lg:grid-cols-[minmax(0,1fr)_328px] lg:gap-6">
              <section aria-label="All pipelines" className="min-w-0">
                <div role="group" aria-label="Filter pipelines" className="mb-3 flex gap-0.5">
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={filter === f.id}
                      onClick={() => setFilter(f.id)}
                      className={cn(
                        'relative h-8 rounded-md px-3 text-sm transition-colors duration-150 ease-swift',
                        filter === f.id ? 'text-fg' : 'text-muted hover:text-fg'
                      )}
                    >
                      {filter === f.id && <SlidingPill id="pipeline-filter" />}
                      <span className="relative">
                        {f.label}
                        {pipelines && (
                          <span className="data ml-1.5 text-xs text-faint">
                            {pipelines.filter(f.match).length}
                          </span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="panel overflow-hidden">
                  {!pipelines &&
                    [0, 1, 2].map((i) => (
                      <div key={i} className="flex gap-3 border-b border-line p-4 last:border-b-0">
                        <div className="h-8 w-8 animate-pulse rounded-md bg-white/[0.05]" />
                        <div className="flex-1 space-y-2.5 py-1">
                          <div className="h-3.5 w-2/5 animate-pulse rounded bg-white/[0.06]" />
                          <div className="h-3 w-3/5 animate-pulse rounded bg-white/[0.04]" />
                          <div className="h-3 w-1/4 animate-pulse rounded bg-white/[0.04]" />
                        </div>
                      </div>
                    ))}

                  <AnimatePresence initial={false} mode="popLayout">
                    {shown.map((p) => (
                      <motion.div
                        key={p.id}
                        layout="position"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={SPRING}
                        className="border-b border-line last:border-b-0"
                      >
                        <PipelineRow pipeline={p} onDelete={setToDelete} />
                      </motion.div>
                    ))}
                  </AnimatePresence>

                  {pipelines && shown.length === 0 && (
                    <p className="px-4 py-12 text-center text-sm text-muted">
                      {pipelines.length === 0
                        ? 'No pipelines left.'
                        : filter === 'failing'
                        ? 'No pipeline failed on its last run.'
                        : filter === 'live'
                          ? 'Nothing is deployed yet. Open a pipeline and deploy it to go live.'
                          : 'No drafts. Everything is deployed.'}
                    </p>
                  )}
                </div>
              </section>

              {data && <ActivityStream pipelines={data} />}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete ${toDelete?.name ?? 'pipeline'}?`}
        body="Its versions and run history go too, and its webhook stops answering. This can’t be undone."
        confirmLabel="Delete pipeline"
        danger
        onConfirm={() => handleDelete(toDelete!)}
        onClose={() => setToDelete(null)}
      />
    </div>
  );
}
