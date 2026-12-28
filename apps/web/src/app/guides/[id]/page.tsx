'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import { ExternalLink, Loader2, RotateCw } from 'lucide-react';
import { api } from '@/lib/api';
import type { Guide } from '@/types';
import { Button } from '@/components/motion-primitives';
import { Explanation } from '@/components/guide/Explanation';
import { Facts } from '@/components/guide/Facts';
import { FileLink } from '@/components/guide/parts';
import { isRunning } from '@/components/guide/status';

/** The page's sections, in order. Only those with something in them are listed. */
function contents({ facts, explanation: e }: Guide): Array<[id: string, label: string]> {
  const all: Array<[string, string, unknown]> = [
    ['what', 'What it is', e],
    ['how', 'How it works', e?.flow.length],
    ['parts', 'The parts', e?.components.length],
    ['read', 'Read these first', e?.readingOrder.length],
    ['watch', 'Watch out for', e?.watchOuts.length],
    ['terms', 'Project terms', e?.terms.length],
    ['stack', 'Built with', facts],
    ['folders', 'Folders', facts?.folders.length],
    ['run', 'Run it', facts && facts.commands.length + facts.settings.length],
    ['docs', 'Its own docs', facts?.docs.length],
  ];
  return all.filter(([, , shown]) => shown).map(([id, label]) => [id, label]);
}

export default function GuidePage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const { data: guide, error, mutate } = useSWR<Guide>(['guide', params.id], () => api.guides.get(params.id), {
    refreshInterval: (g) => (isRunning(g) ? 2000 : 0),
    revalidateOnFocus: false,
  });
  const [redoing, setRedoing] = useState(false);
  const [redoError, setRedoError] = useState('');

  useEffect(() => {
    if (guide) document.title = `${guide.owner}/${guide.repo} guide · Pipedream-lite`;
  }, [guide]);

  const redo = async () => {
    setRedoing(true);
    setRedoError('');
    try {
      const fresh = await api.guides.create(`${guide!.owner}/${guide!.repo}`);
      router.push(`/guides/${fresh.id}`);
    } catch (err: any) {
      setRedoError(err.message);
      setRedoing(false);
    }
  };

  if (!guide) {
    return (
      <div className="flex min-h-[calc(100dvh-3rem)] items-center justify-center p-6">
        {error ? (
          <div role="alert" className="max-w-sm text-center">
            <h1 className="text-lg font-semibold">This guide didn’t open</h1>
            <p className="mt-2 text-sm text-muted">{error.message}</p>
            <div className="mt-5 flex justify-center gap-2">
              <Button onClick={() => mutate()}>Try again</Button>
              <Button variant="ghost" onClick={() => router.push('/guides')}>
                All guides
              </Button>
            </div>
          </div>
        ) : (
          <Loader2 aria-label="Loading" className="h-5 w-5 animate-spin text-faint" />
        )}
      </div>
    );
  }

  const { facts, explanation } = guide;
  const repo = facts?.repo;

  return (
    <div className="mx-auto max-w-[1080px] px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <header className="pb-10">
        <h1 className="break-words text-[32px] font-semibold leading-[1.1] sm:text-[42px]">
          <span className="text-muted">{guide.owner}/</span>
          {guide.repo}
        </h1>
        {repo?.description && <p className="mt-3 max-w-[64ch] text-base leading-7 text-muted">{repo.description}</p>}
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-faint">
          <a
            href={`https://github.com/${guide.owner}/${guide.repo}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded text-muted transition-colors duration-150 ease-swift hover:text-fg"
          >
            GitHub <ExternalLink className="h-3 w-3" />
          </a>
          {facts && repo && (
            <>
              <span>
                {facts.incomplete && 'Over '}
                {facts.fileCount.toLocaleString('en-IN')} files
              </span>
              {repo.license && <span>{repo.license}</span>}
              <span>
                At commit <span className="data">{repo.commit.slice(0, 7)}</span>
                {repo.committedAt &&
                  `, ${new Date(repo.committedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`}
              </span>
            </>
          )}
          {guide.status === 'READY' && (
            <Button variant="ghost" onClick={redo} disabled={redoing} className="-my-1 h-7">
              <RotateCw className="h-3 w-3" />
              {redoing ? 'Starting…' : 'Make it again'}
            </Button>
          )}
        </div>
        {redoError && (
          <p role="alert" className="mt-3 text-sm text-failed-soft">
            {redoError}
          </p>
        )}

        <div role="status">
          {isRunning(guide) && (
            <div className="panel mt-8 flex items-start gap-3 p-4">
              <Loader2 className="mt-0.5 h-4 w-4 flex-shrink-0 animate-spin text-live" />
              <div className="text-sm">
                <p className="font-medium">
                  {guide.status === 'READING' ? 'Reading the repository' : 'Writing the explanation'}
                </p>
                <p className="mt-1 text-muted">
                  {guide.status === 'READING'
                    ? 'Fetching its files from GitHub.'
                    : `AI is reading ${guide.filesRead.length} files. This can take a few minutes, and you can leave the page. The facts below are ready now.`}
                </p>
              </div>
            </div>
          )}
          {guide.note && (
            <div className="panel mt-8 p-4 text-sm">
              <p className={guide.status === 'FAILED' ? 'text-failed-soft' : 'text-muted'}>{guide.note}</p>
              {guide.status === 'FAILED' && (
                <div className="mt-4 flex gap-2">
                  <Button onClick={redo} disabled={redoing}>
                    <RotateCw className="h-3.5 w-3.5" />
                    Try again
                  </Button>
                  <Button variant="ghost" onClick={() => router.push('/guides')}>
                    Use another link
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {facts && repo && (
        <div className="grid gap-x-14 lg:grid-cols-[minmax(0,1fr)_180px]">
          <div className="min-w-0 space-y-12">
            {explanation && <Explanation repo={repo} data={explanation} />}
            <Facts facts={facts} />
            {explanation && (
              <details className="border-t border-line pt-6 text-sm text-muted">
                <summary className="cursor-pointer rounded leading-6">
                  AI wrote the explanation from {guide.filesRead.length} of {facts.fileCount.toLocaleString('en-IN')}{' '}
                  files, so check the code before relying on a detail. Show the files
                </summary>
                <div className="mt-4 flex flex-col items-start gap-1.5">
                  {guide.filesRead.map((p) => (
                    <FileLink key={p} repo={repo} path={p} />
                  ))}
                </div>
              </details>
            )}
          </div>
          <nav aria-label="On this page" className="hidden lg:block">
            <ul className="sticky top-20 space-y-0.5 border-l border-line text-sm">
              {contents(guide).map(([id, label]) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="block rounded py-1 pl-4 text-muted transition-colors duration-150 ease-swift hover:text-fg"
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      )}
    </div>
  );
}
