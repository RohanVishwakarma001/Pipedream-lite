'use client';

import { motion } from 'framer-motion';
import type { Pipeline } from '@/types';
import { cn, successRate } from '@/lib/utils';
import { EASE } from '@/lib/motion';
import { Spotlight, Stagger, StaggerItem } from '@/components/motion-primitives';
import { SampleTag } from '@/components/ui/StatusBadge';

const inr = new Intl.NumberFormat('en-IN');

// The API has no task metering or latency percentiles yet (docs/BLUEPRINT.md, days 22-23).
// These two tiles show the intended design and are tagged as samples on screen.
const SAMPLE_QUOTA = { used: 6420, limit: 10000 };
const SAMPLE_P95 = { ms: 42, series: [58, 55, 61, 52, 49, 54, 47, 50, 44, 46, 51, 45, 43, 47, 42] };

export function MetricsBento({ pipelines }: { pipelines?: Pipeline[] }) {
  return (
    <Stagger className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
      <StaggerItem className="sm:col-span-2 lg:col-span-5">
        <RunsTile pipelines={pipelines} />
      </StaggerItem>
      <StaggerItem className="lg:col-span-4">
        <QuotaTile />
      </StaggerItem>
      <StaggerItem className="lg:col-span-3">
        <LatencyTile />
      </StaggerItem>
    </Stagger>
  );
}

function Tile({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Spotlight className="panel flex h-full min-h-[148px] flex-col p-4">
      <div className="relative flex h-5 items-center justify-between gap-3">
        <h2 className="text-sm font-medium tracking-normal text-muted">{title}</h2>
        {aside}
      </div>
      <div className="relative flex flex-1 flex-col justify-end">{children}</div>
    </Spotlight>
  );
}

function RunsTile({ pipelines }: { pipelines?: Pipeline[] }) {
  const list = (pipelines ?? [])
    .map((p) => ({ id: p.id, name: p.name, runs: p._count?.runs ?? 0, ok: p.successCount ?? 0 }))
    .sort((a, b) => b.runs - a.runs);
  const total = list.reduce((n, p) => n + p.runs, 0);
  const ok = list.reduce((n, p) => n + p.ok, 0);
  const bars = list.filter((p) => p.runs > 0).slice(0, 5);
  const max = bars[0]?.runs ?? 1;

  return (
    <Tile title="Runs, all time">
      <div className="flex items-end gap-6 pt-4">
        <div className="flex-shrink-0">
          <div className="data text-[34px] font-medium leading-none tracking-heading">
            {pipelines ? inr.format(total) : '—'}
          </div>
          <div className="mt-2.5 text-xs text-muted">
            {total > 0 ? (
              <>
                <span className="data text-fg">{successRate(ok, total)}%</span> succeeded
              </>
            ) : (
              'No runs yet'
            )}
          </div>
        </div>
        {bars.length > 0 && (
          <ul aria-label="Runs by pipeline" className="min-w-0 flex-1 space-y-1.5">
            {bars.map((p) => (
              <li key={p.id} className="flex items-center gap-2 text-2xs text-faint">
                <span className="w-[42%] truncate">{p.name}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-sm bg-white/[0.05]">
                  <motion.span
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: p.runs / max }}
                    transition={{ duration: 0.8, ease: EASE, delay: 0.2 }}
                    className="block h-full origin-left rounded-sm bg-fg/70"
                  />
                </span>
                <span className="data w-10 text-right text-muted">{inr.format(p.runs)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Tile>
  );
}

function QuotaTile() {
  const { used, limit } = SAMPLE_QUOTA;
  const ticks = 40;
  const filled = Math.round((used / limit) * ticks);
  return (
    <Tile title="Task quota" aside={<SampleTag />}>
      <div className="data pt-4 text-[22px] font-medium leading-none tracking-heading">
        {inr.format(used)}
        <span className="text-faint"> / {inr.format(limit)} tasks</span>
      </div>
      <div aria-hidden className="mt-3.5 flex h-5 gap-[2px]">
        {Array.from({ length: ticks }, (_, i) => (
          <motion.span
            key={i}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2, delay: 0.2 + i * 0.012 }}
            className={cn('flex-1 rounded-[1px]', i < filled ? 'bg-fg/80' : 'bg-white/[0.07]')}
          />
        ))}
      </div>
      <div className="mt-2.5 text-xs text-faint">Tasks aren’t metered yet.</div>
    </Tile>
  );
}

function LatencyTile() {
  return (
    <Tile title="p95 latency" aside={<SampleTag />}>
      <div className="flex items-end justify-between gap-4 pt-4">
        <div className="data text-[34px] font-medium leading-none tracking-heading">
          {SAMPLE_P95.ms}
          <span className="text-lg text-faint">ms</span>
        </div>
        <Sparkline values={SAMPLE_P95.series} />
      </div>
      <div className="mt-2.5 text-xs text-faint">Percentiles aren’t recorded yet.</div>
    </Tile>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const w = 104;
  const h = 34;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const pts = values.map((v, i) => [
    (i / (values.length - 1)) * (w - 8) + 2,
    h - 4 - ((v - min) / span) * (h - 8),
  ]);
  const [ex, ey] = pts[pts.length - 1];
  return (
    <svg width={w} height={h} aria-hidden className="flex-shrink-0">
      <motion.path
        d={`M${pts.map((p) => p.join(' ')).join(' L')}`}
        fill="none"
        stroke="#A1A1AA"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray={1}
        initial={{ strokeDashoffset: 1 }}
        animate={{ strokeDashoffset: 0 }}
        transition={{ duration: 0.9, ease: EASE, delay: 0.25 }}
      />
      <circle cx={ex} cy={ey} r={2.5} fill="#FAFAFA" />
    </svg>
  );
}
