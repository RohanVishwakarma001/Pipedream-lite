'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import { Loader2, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import type { GuideSummary } from '@/types';
import { Button } from '@/components/motion-primitives';
import { ConfirmDialog } from '@/components/ui/Modal';
import { isRunning } from '@/components/guide/status';

const STATUS = { READING: 'Reading the code…', EXPLAINING: 'Writing…', READY: '', FAILED: 'Failed' } as const;



export default function GuidesPage() {
  const router = useRouter();
  const { data: guides, error: loadError, mutate } = useSWR<GuideSummary[]>('guides', () => api.guides.list(), {
    refreshInterval: (list) => (list?.some(isRunning) ? 3000 : 0),
  });
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toDelete, setToDelete] = useState<GuideSummary | null>(null);

  const [deleteError, setDeleteError] = useState('');

  /** The row goes at once, and comes back if the server refuses. */
  const handleDelete = (target: GuideSummary) => {
    setDeleteError('');
    mutate(api.guides.delete(target.id).then(() => undefined), {
      optimisticData: (list) => (list ?? []).filter((g) => g.id !== target.id),
      populateCache: false,
      rollbackOnError: true,
    }).catch((e) => setDeleteError(`The ${target.repo} guide wasn’t deleted. ${e?.message || 'Try again.'}`));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const guide = await api.guides.create(url);
      router.push(`/guides/${guide.id}`);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[820px] px-4 pb-20 pt-10 sm:px-6 sm:pt-16">
      <h1 className="text-[34px] font-semibold leading-[1.08] sm:text-[44px]">Understand a codebase</h1>
      <p className="mt-4 max-w-[60ch] text-[15px] leading-7 text-muted">
        Paste a public GitHub repository. You get a guide to what it does, how the code fits together, what
        it’s built with and which files to read first.
      </p>

      <form onSubmit={handleSubmit} className="mt-8">
        <label htmlFor="repo" className="mb-1.5 block text-sm font-medium">
          Repository link
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="repo"
            required
            maxLength={300}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/pallets/flask"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'repo-error' : undefined}
            className="field h-11 flex-1 font-mono"
          />
          <Button type="submit" variant="primary" disabled={busy} className="h-11 px-5 text-sm">
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {busy ? 'Starting…' : 'Make a guide'}
          </Button>
        </div>
        {error && (
          <p id="repo-error" role="alert" className="mt-2.5 text-sm text-failed-soft">
            {error}
          </p>
        )}
      </form>

      <section aria-label="Your guides" className="mt-14">
        {loadError && !guides && (
          <p role="alert" className="text-sm text-muted">
            Your guides didn’t load.{' '}
            <button type="button" onClick={() => mutate()} className="rounded text-fg underline underline-offset-4">
              Try again
            </button>
          </p>
        )}
        {deleteError && (
          <p role="alert" className="mb-3 text-sm text-failed-soft">
            {deleteError}
          </p>
        )}
        {!(loadError && !guides) && <h2 className="mb-3 text-base font-semibold">Your guides</h2>}
        {!guides && !loadError && (
          <div role="status" aria-label="Loading your guides" className="border-t border-line">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex h-[49px] items-center gap-4 border-b border-line">
                <div className="h-3.5 w-2/5 animate-pulse rounded bg-white/[0.06]" />
                <div className="h-3 w-16 animate-pulse rounded bg-white/[0.04]" />
              </div>
            ))}
          </div>
        )}
        {guides?.length === 0 && (
          <p className="border-t border-line py-8 text-sm text-muted">
            No guides yet. Paste a link above to make your first.
          </p>
        )}
        {guides && guides.length > 0 && (
          <>
            <ul className="border-t border-line">
              {guides.map((g) => (
                <li key={g.id} className="flex items-center gap-2 border-b border-line">
                  <Link
                    href={`/guides/${g.id}`}
                    className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 gap-y-1 rounded py-3.5 text-sm"
                  >
                    <span className="min-w-0 truncate font-medium">
                      <span className="text-muted">{g.owner}/</span>
                      {g.repo}
                    </span>
                    <span className={g.status === 'FAILED' ? 'text-xs text-failed-soft' : 'text-xs text-faint'}>
                      {STATUS[g.status] || timeAgo(g.createdAt)}
                    </span>
                  </Link>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete the ${g.owner}/${g.repo} guide`}
                    onClick={() => setToDelete(g)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete the ${toDelete?.repo ?? ''} guide?`}
        body="The repository itself isn’t touched. You can make the guide again later."
        confirmLabel="Delete guide"
        danger
        onConfirm={() => handleDelete(toDelete!)}
        onClose={() => setToDelete(null)}
      />
    </div>
  );
}
