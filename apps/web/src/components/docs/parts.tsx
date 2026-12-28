import Image, { type StaticImageData } from 'next/image';
import { CopyButton } from '@/components/motion-primitives';

export function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-14 border-t border-line py-14">
      <h2 className="text-[26px] font-semibold leading-tight sm:text-[30px]">{title}</h2>
      <div className="mt-5 space-y-5 text-[15px] leading-7 text-muted [&>ol]:max-w-[68ch] [&>p]:max-w-[68ch] [&>ul]:max-w-[68ch]">{children}</div>
    </section>
  );
}

export const H3 = ({ children }: { children: React.ReactNode }) => (
  <h3 className="!mt-10 text-[17px] font-medium tracking-[-0.015em] text-fg">{children}</h3>
);

export const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="break-words rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[13px] text-fg">{children}</code>
);

export const B = ({ children }: { children: React.ReactNode }) => <strong className="font-medium text-fg">{children}</strong>;

export function CodeBlock({ label, children }: { label: string; children: string }) {
  return (
    <figure className="overflow-hidden rounded-lg border border-line bg-well">
      <figcaption className="flex h-9 items-center justify-between border-b border-line pl-4 pr-1.5 text-xs text-faint">
        {label}
        <CopyButton text={children} label={`Copy ${label.toLowerCase()}`} />
      </figcaption>
      <pre tabIndex={0} aria-label={label} className="overflow-x-auto p-4 font-mono text-[13px] leading-6 text-fg [font-variant-ligatures:none]">
        {children}
      </pre>
    </figure>
  );
}

/** A screenshot. Opens at full size, because the text in it is small on a phone. */
export function Shot({ src, alt, children, eager }: { src: StaticImageData; alt: string; children: React.ReactNode; eager?: boolean }) {
  return (
    <figure className="!my-8">
      <a href={src.src} aria-label={`Open full size: ${alt}`} className="block overflow-hidden rounded-xl border border-line transition-colors duration-150 ease-swift hover:border-line-strong">
        <Image src={src} alt={alt} sizes="(min-width: 1024px) 780px, 100vw" priority={eager} className="h-auto w-full" />
      </a>
      <figcaption className="mt-2.5 text-xs leading-5 text-faint">{children}</figcaption>
    </figure>
  );
}

/** Rows become stacked blocks on a phone, so nothing needs sideways scrolling. */
export function Table({ head, rows }: { head: string[]; rows: Array<{ key: string; cells: React.ReactNode[] }> }) {
  return (
    <table className="w-full text-left text-sm leading-6">
      <thead className="max-sm:sr-only">
        <tr className="text-xs text-faint">
          {head.map((h) => (
            <th key={h} scope="col" className="pb-2.5 pr-6 font-normal">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t border-line align-top max-sm:block max-sm:py-3.5">
            {r.cells.map((cell, i) =>
              i === 0 ? (
                <th key={i} scope="row" className="font-medium text-fg max-sm:block sm:py-3.5 sm:pr-6">{cell}</th>
              ) : (
                <td key={i} className="max-sm:mt-1 max-sm:block sm:py-3.5 sm:pr-6 sm:last:pr-0">{cell}</td>
              )
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const BOXES = [
  { x: 0, title: 'Your shop', sub: 'sends a request' },
  { x: 188, title: 'API', sub: 'saves the run' },
  { x: 376, title: 'Queue', sub: 'holds it in Redis' },
  { x: 564, title: 'Worker', sub: 'runs each step' },
];

/** How a request travels. The numbered list beside it says the same, so this is hidden from screen readers. */
export function SystemDiagram() {
  const box = (x: number, y: number, title: string, sub: string) => (
    <g key={title} transform={`translate(${x} ${y})`}>
      <rect width={140} height={58} rx={10} fill="#111113" stroke="#fff" strokeOpacity={0.14} />
      <text x={14} y={25} fill="#FAFAFA" className="text-[13px] font-medium">{title}</text>
      <text x={14} y={43} fill="#A1A1AA" className="text-[11.5px]">{sub}</text>
    </g>
  );
  const line = (d: string) => <path key={d} d={d} fill="none" stroke="#fff" strokeOpacity={0.32} strokeWidth={1.5} markerEnd="url(#docs-arrow)" />;
  return (
    <svg aria-hidden viewBox="-2 -2 708 232" className="!my-8 hidden h-auto w-full sm:block">
      <defs>
        <marker id="docs-arrow" viewBox="0 0 8 8" refX={7} refY={4} markerWidth={7} markerHeight={7} orient="auto">
          <path d="M0 0 L8 4 L0 8 Z" fill="#A1A1AA" />
        </marker>
      </defs>
      {['M140 29 H186', 'M328 29 H374', 'M516 29 H562', 'M258 58 V166', 'M600 58 C600 120 420 120 340 166', 'M640 58 V166'].map(line)}
      {BOXES.map((b) => box(b.x, 0, b.title, b.sub))}
      {box(188, 168, 'PostgreSQL', 'keeps every run')}
      {box(564, 168, 'Other services', 'Slack, Shippo, any API')}
    </svg>
  );
}
