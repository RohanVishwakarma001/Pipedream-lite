import type { GuideExplanation } from '@/types';
import dynamic from 'next/dynamic';
import { ChartLoading } from './parts';
import { FileLink, Files, Section, type Repo } from './parts';

const FlowChart = dynamic(() => import('./FlowChart').then((m) => m.FlowChart), { ssr: false, loading: ChartLoading });

const prose = 'max-w-[68ch] text-[15px] leading-7 text-muted';

export function Explanation({ repo, data, children }: { repo: Repo; data: GuideExplanation; children?: React.ReactNode }) {
  return (
    <>
      <Section id="what" title="What it is">
        <p className="max-w-[62ch] text-[17px] leading-8 text-fg">{data.summary}</p>
        <p className={`mt-4 ${prose}`}>{data.architecture}</p>
      </Section>

      {data.flow.length > 0 && (
        <Section id="how" title="How it works">
          {data.flowchart && data.flowchart.nodes.length > 1 && (
            <div className="mb-6">
              <FlowChart repo={repo} data={data.flowchart} />
            </div>
          )}
          <ol className="relative space-y-7 before:absolute before:bottom-3 before:left-[11px] before:top-3 before:w-px before:bg-line-strong">
            {data.flow.map((s, i) => (
              <li key={i} className="relative pl-10">
                <span className="data absolute left-0 top-0.5 flex h-6 w-6 items-center justify-center rounded-full border border-line-strong bg-canvas text-xs">
                  {i + 1}
                </span>
                <h3 className="text-[15px] font-medium leading-7">{s.title}</h3>
                <p className={prose}>{s.detail}</p>
                <Files repo={repo} paths={s.files} />
              </li>
            ))}
          </ol>
        </Section>
      )}

      {children}

      {data.components.length > 0 && (
        <Section id="parts" title="The parts">
          <dl>
            {data.components.map((c) => (
              <div
                key={c.name}
                className="grid gap-x-8 gap-y-1 border-t border-line py-5 first:border-t-0 first:pt-0 md:grid-cols-[190px_minmax(0,1fr)]"
              >
                <dt className="text-[15px] font-medium leading-7">{c.name}</dt>
                <dd>
                  <p className={prose}>{c.role}</p>
                  {c.uses.length > 0 && <p className="mt-1 text-sm text-faint">Uses {c.uses.join(', ')}</p>}
                  <Files repo={repo} paths={c.files} />
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      {data.readingOrder.length > 0 && (
        <Section id="read" title="Read these first">
          <ol className="space-y-4">
            {data.readingOrder.map((r, i) => (
              <li key={r.path} className="flex gap-4">
                <span className="data w-5 flex-shrink-0 text-right text-sm leading-7 text-faint">{i + 1}</span>
                <div className="min-w-0">
                  <FileLink repo={repo} path={r.path} />
                  <p className={prose}>{r.why}</p>
                </div>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {data.watchOuts.length > 0 && (
        <Section id="watch" title="Watch out for">
          <ul className="space-y-5">
            {data.watchOuts.map((w, i) => (
              <li key={i}>
                <p className={prose}>{w.point}</p>
                <Files repo={repo} paths={w.files} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {data.terms.length > 0 && (
        <Section id="terms" title="Project terms">
          <dl className="space-y-4">
            {data.terms.map((t) => (
              <div key={t.term}>
                <dt className="text-[15px] font-medium">{t.term}</dt>
                <dd className={prose}>{t.meaning}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
    </>
  );
}
