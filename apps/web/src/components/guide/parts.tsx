import type { GuideFacts } from '@/types';

export type Repo = GuideFacts['repo'];

const encode = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/** Links to the exact commit the guide describes, so it stays right as the project moves on. */
export function FileLink({ repo, path, folder }: { repo: Repo; path: string; folder?: boolean }) {
  return (
    <a
      href={`https://github.com/${repo.owner}/${repo.repo}/${folder ? 'tree' : 'blob'}/${repo.commit}/${encode(path)}`}
      target="_blank"
      rel="noreferrer"
      className="break-all rounded font-mono text-xs text-muted underline decoration-line-strong underline-offset-4 transition-colors duration-150 ease-swift hover:text-fg hover:decoration-fg"
    >
      {path}
      {folder && '/'}
    </a>
  );
}

export function Files({ repo, paths }: { repo: Repo; paths: string[] }) {
  if (paths.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
      {paths.map((p) => (
        <FileLink key={p} repo={repo} path={p} />
      ))}
    </div>
  );
}

export function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20 border-t border-line pt-8">
      <h2 id={`${id}-title`} className="mb-5 text-[22px] font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Holds a chart's place while its code loads. */
export function ChartLoading() {
  return <div role="status" aria-label="Loading the chart" className="panel h-[420px] animate-pulse" />;
}
