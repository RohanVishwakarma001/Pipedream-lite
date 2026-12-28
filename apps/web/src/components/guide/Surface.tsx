import type { GuideFacts } from '@/types';
import { timeAgo } from '@/lib/utils';
import { FileLink, Section } from './parts';

const FIRST = 12;

/** Shows the first few rows, with the rest one click away. */
function Rows({ items }: { items: React.ReactNode[] }) {
  return (
    <>
      <ul>{items.slice(0, FIRST)}</ul>
      {items.length > FIRST && (
        <details className="group">
          <summary className="cursor-pointer rounded py-3 text-sm text-muted hover:text-fg group-open:hidden">
            Show {items.length - FIRST} more
          </summary>
          <ul>{items.slice(FIRST)}</ul>
        </details>
      )}
    </>
  );
}

export function Surface({ facts }: { facts: GuideFacts }) {
  const { repo, routes = [], models = [] } = facts;
  return (
    <>
      {routes.length > 0 && (
        <Section id="routes" title="Pages and endpoints">
          <Rows
            items={routes.map((r) => (
              <li key={`${r.method} ${r.route} ${r.path}`} className="grid gap-x-6 gap-y-0.5 border-b border-line py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <span className="data flex min-w-0 gap-3 text-xs">
                  <span className="w-12 flex-shrink-0 text-faint">{r.method}</span>
                  <span className="break-all text-fg">{r.route}</span>
                </span>
                <span className="pl-[60px] sm:pl-0">
                  <FileLink repo={repo} path={r.path} />
                </span>
              </li>
            ))}
          />
          <p className="mt-3 text-xs text-faint">As written in each file. A prefix added elsewhere isn’t shown.</p>
        </Section>
      )}

      {models.length > 0 && (
        <Section id="models" title="Data it stores">
          <Rows
            items={models.map((m) => (
              <li key={m.name} className="grid gap-x-6 gap-y-0.5 border-b border-line py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <span className="min-w-0 text-sm">
                  <span className="data break-all">{m.name}</span>
                  {m.links.length > 0 && <span className="block text-xs text-faint">Linked to {m.links.join(', ')}</span>}
                </span>
                <span>
                  <FileLink repo={repo} path={m.path} />
                </span>
              </li>
            ))}
          />
        </Section>
      )}
    </>
  );
}

export function Activity({ repo }: { repo: GuideFacts['repo'] }) {
  const { contributors = [], commits = [], release } = repo;
  if (!contributors.length && !commits.length && !release) return null;
  const base = `https://github.com/${repo.owner}/${repo.repo}`;
  const link = 'rounded hover:underline hover:underline-offset-4';
  return (
    <Section id="activity" title="Activity">
      {release && (
        <p className="mb-6 text-sm text-muted">
          Latest release{' '}
          <a href={`${base}/releases/tag/${encodeURIComponent(release.tag)}`} target="_blank" rel="noreferrer" className={`data text-fg ${link}`}>
            {release.tag}
          </a>
          {release.publishedAt && `, ${timeAgo(release.publishedAt)}`}
        </p>
      )}
      <div className="grid gap-x-12 gap-y-8 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {commits.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-medium">Recent commits</h3>
            <ul>
              {commits.map((c) => (
                <li key={c.sha} className="border-b border-line py-2">
                  <a href={`${base}/commit/${c.sha}`} target="_blank" rel="noreferrer" className={`block truncate text-sm ${link}`} title={c.title}>
                    {c.title}
                  </a>
                  <span className="text-xs text-faint">{[c.author, c.date && timeAgo(c.date)].filter(Boolean).join(', ')}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {contributors.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-medium">Top contributors</h3>
            <ul>
              {contributors.map((p) => (
                <li key={p.login} className="flex items-baseline justify-between gap-4 border-b border-line py-2 text-sm">
                  <a href={`https://github.com/${encodeURIComponent(p.login)}`} target="_blank" rel="noreferrer" className={`truncate ${link}`}>
                    {p.login}
                  </a>
                  <span className="data flex-shrink-0 text-xs text-faint">
                    {p.commits.toLocaleString('en-IN')} {p.commits === 1 ? 'commit' : 'commits'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Section>
  );
}

/** The repository at a glance. */
export function Stats({ facts }: { facts: GuideFacts }) {
  const { repo } = facts;
  const stats: Array<[string, string | number | undefined]> = [
    ['Stars', repo.stars],
    ['Forks', repo.forks],
    ['Open issues and PRs', repo.openIssues],
    ['Files', facts.fileCount],
    ['Test files', facts.testCount],
    ['Started', repo.createdAt ? new Date(repo.createdAt).getFullYear().toString() : undefined],
  ];
  const total = facts.languages.reduce((sum, l) => sum + l.percent, 0) || 1;
  const shade = (i: number) => ['#FAFAFA', '#A1A1AA', '#71717A', '#52525B', '#3F3F46'][Math.min(i, 4)];
  return (
    <div className="mt-8">
      <dl className="flex flex-wrap gap-x-10 gap-y-4">
        {stats.map(([name, value]) =>
          value === undefined ? null : (
            <div key={name} className="flex flex-col-reverse">
              <dt className="text-xs text-faint">{name}</dt>
              <dd className="data text-xl font-medium">
                {name === 'Files' && facts.incomplete && '>'}
                {typeof value === 'number' ? value.toLocaleString('en-IN') : value}
              </dd>
            </div>
          )
        )}
      </dl>
      {facts.languages.length > 0 && (
        <div className="mt-7">
          <div aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
            {facts.languages.map((l, i) => (
              <span key={l.name} style={{ width: `${(l.percent / total) * 100}%`, background: shade(i) }} />
            ))}
          </div>
          <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
            {facts.languages.map((l, i) => (
              <li key={l.name} className="flex items-center gap-1.5">
                <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: shade(i) }} />
                {l.name} <span className="data text-faint">{l.percent}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {repo.topics && repo.topics.length > 0 && <p className="mt-4 text-xs text-faint">Topics: {repo.topics.join(', ')}</p>}
    </div>
  );
}
