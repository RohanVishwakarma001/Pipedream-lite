'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import type { Pipeline } from '@/types';
import { copyToClipboard, formatDuration, getWebhookUrl, successRate, timeAgo } from '@/lib/utils';
import { Button, CopyGlyph, Spotlight } from '@/components/motion-primitives';
import { NodeGlyph } from '@/components/ui/Monogram';
import { DeployBadge, StatusBadge } from '@/components/ui/StatusBadge';

const inr = new Intl.NumberFormat('en-IN');

export function PipelineRow({
  pipeline,
  onDelete,
}: {
  pipeline: Pipeline;
  onDelete: (pipeline: Pipeline) => void;
}) {
  const [copied, setCopied] = useState(false);
  const { lastRun } = pipeline;
  const runs = pipeline._count?.runs ?? 0;

  const handleCopy = () => {
    copyToClipboard(getWebhookUrl(pipeline.webhookKey));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Spotlight className="px-4 py-4" border={false}>
      <div className="relative flex items-start gap-3">
        <NodeGlyph
          type="webhook_trigger"
          hints={[pipeline.name, pipeline.tags?.join(' ')]}
          className="mt-0.5 h-8 w-8"
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <h3 className="min-w-0 truncate text-[15px] font-medium tracking-[-0.01em]">
              {/* The link's ::after covers the row; buttons sit above it on z-10. */}
              <Link
                href={`/pipelines/${pipeline.id}`}
                className="after:absolute after:-inset-x-4 after:-inset-y-4 focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-fg/75"
              >
                {pipeline.name}
              </Link>
            </h3>
            <DeployBadge live={pipeline.isDeployed} />
          </div>

          {pipeline.description && (
            <p className="mt-1 line-clamp-2 max-w-[62ch] text-sm text-muted">{pipeline.description}</p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-faint">
            {lastRun && (
              <span className="flex items-center gap-2">
                <StatusBadge status={lastRun.status} />
                <span className="data">{timeAgo(lastRun.startedAt)}</span>
                {lastRun.durationMs != null && (
                  <span className="data text-muted">{formatDuration(lastRun.durationMs)}</span>
                )}
              </span>
            )}
            <span>
              <span className="data text-muted">{inr.format(runs)}</span> {runs === 1 ? 'run' : 'runs'}
            </span>
            {pipeline.successCount !== undefined && runs > 0 && (
              <span>
                <span className="data text-muted">{successRate(pipeline.successCount, runs)}%</span>{' '}
                succeeded
              </span>
            )}
            {pipeline.tags?.slice(0, 3).map((tag) => (
              <span key={tag} className="font-mono text-2xs">
                #{tag}
              </span>
            ))}
          </div>

          {pipeline.isDeployed && (
            <button
              type="button"
              onClick={handleCopy}
              aria-label={copied ? 'Webhook URL copied' : `Copy webhook URL for ${pipeline.name}`}
              className="relative z-10 mt-3 inline-flex h-7 max-w-full items-center gap-2 rounded-md border border-line bg-well px-2 text-muted transition-colors duration-150 ease-swift hover:border-line-strong hover:text-fg"
            >
              <span className="data truncate text-2xs">/webhook/{pipeline.webhookKey}</span>
              <CopyGlyph copied={copied} className="h-3 w-3" />
            </button>
          )}
        </div>

        <Button
          variant="ghost"
          size="icon"
          aria-label={`Delete ${pipeline.name}`}
          onClick={() => onDelete(pipeline)}
          className="z-10 -mr-1 text-faint hover:bg-failed/10 hover:text-failed-soft md:opacity-0 md:focus-visible:opacity-100 md:group-hover/spot:opacity-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </Spotlight>
  );
}
