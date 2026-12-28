import type { GuideFacts } from '@/types';
import { CopyButton } from '@/components/motion-primitives';
import { FileLink, Section } from './parts';

export function Facts({ facts }: { facts: GuideFacts }) {
  const { repo } = facts;
  const categories = Array.from(new Set(facts.stack.map((s) => s.category)));

  return (
    <>
      <Section id="stack" title="Built with">
        {facts.languages.length > 0 && (
          <p className="data mb-5 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {facts.languages.map((l) => (
              <span key={l.name}>
                {l.name} <span className="text-faint">{l.percent}%</span>
              </span>
            ))}
          </p>
        )}
        {categories.length > 0 ? (
          <dl>
            {categories.map((c) => (
              <div key={c} className="grid gap-x-8 gap-y-1 border-t border-line py-3 sm:grid-cols-[190px_minmax(0,1fr)]">
                <dt className="text-sm text-faint">{c}</dt>
                <dd className="text-[15px] leading-7">
                  {facts.stack
                    .filter((s) => s.category === c)
                    .map((s) => s.name)
                    .join(', ')}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted">No well-known frameworks or services turned up in its dependency files.</p>
        )}
      </Section>

      {facts.folders.length > 0 && (
        <Section id="folders" title="Folders">
          <ul className="grid gap-x-10 sm:grid-cols-2">
            {facts.folders.map((f) => (
              <li key={f.path} className="flex items-baseline justify-between gap-4 border-b border-line py-2">
                <FileLink repo={repo} path={f.path} folder />
                <span className="data flex-shrink-0 text-xs text-faint">
                  {f.files} {f.files === 1 ? 'file' : 'files'}
                </span>
              </li>
            ))}
          </ul>
          {facts.entryPoints.length > 0 && (
            <div className="mt-6">
              <h3 className="mb-2 text-sm font-medium">Where the code likely starts</h3>
              <div className="flex flex-col items-start gap-1.5">
                {facts.entryPoints.map((p) => (
                  <FileLink key={p} repo={repo} path={p} />
                ))}
              </div>
            </div>
          )}
        </Section>
      )}

      {(facts.commands.length > 0 || facts.settings.length > 0) && (
        <Section id="run" title="Run it">
          {facts.commands.length > 0 && (
            <ul>
              {facts.commands.map((c) => (
                <li key={c.command} className="flex items-center gap-3 border-b border-line py-1.5">
                  <div className="grid min-w-0 flex-1 gap-x-6 sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                    <code className="data truncate text-xs text-fg">{c.command}</code>
                    <span className="data truncate text-xs text-faint" title={c.runs}>
                      {c.runs}
                    </span>
                  </div>
                  <CopyButton text={c.command} label={`Copy ${c.command}`} />
                </li>
              ))}
            </ul>
          )}
          {facts.settings.length > 0 && (
            <div className="mt-6">
              <h3 className="mb-2 text-sm font-medium">Settings it expects</h3>
              <p className="data flex flex-wrap gap-x-5 gap-y-1.5 break-all text-xs text-muted">
                {facts.settings.map((s) => (
                  <span key={s.name}>{s.name}</span>
                ))}
              </p>
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
                From
                {Array.from(new Set(facts.settings.map((s) => s.path))).map((p) => (
                  <FileLink key={p} repo={repo} path={p} />
                ))}
              </p>
            </div>
          )}
        </Section>
      )}

      {facts.docs.length > 0 && (
        <Section id="docs" title="Its own docs">
          <div className="flex flex-col items-start gap-1.5">
            {facts.docs.map((p) => (
              <FileLink key={p} repo={repo} path={p} />
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
