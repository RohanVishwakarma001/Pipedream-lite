'use client';

import { useMemo, useState } from 'react';
import type { GuideCodeMap } from '@/types';
import { Chart, type ChartNode, type Shape } from './Chart';
import { Detail, Jump } from './Detail';
import { FileLink, type Repo } from './parts';

const SHOWN = 12;
const nameOf = (id: string) => id || '(top level)';
/** Service names can't clash with paths, which never contain a colon followed by a space. */
const serviceId = (name: string) => `service: ${name}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function CodeMap({ repo, map }: { repo: Repo; map: GuideCodeMap }) {
  const [selected, setSelected] = useState<string | null>(null);

  const { nodes, edges } = useMemo(() => {
    const groups: ChartNode[] = map.groups.map((g) => ({
      id: g.id,
      label: nameOf(g.id),
      // A single file is its own label.
      sub: g.files.length === 1 && g.files[0] === g.id ? undefined : plural(g.files.length, 'file'),
      shape: g.entry ? 'pill' : 'box',
      strong: g.entry,
      mono: true,
    }));
    const services: ChartNode[] = map.services.map((s) => ({ id: serviceId(s.name), label: s.name, shape: s.category === 'Data' ? 'store' : 'dashed' }));
    return {
      nodes: [...groups, ...services],
      edges: [
        ...map.links.map((l) => ({ from: l.from, to: l.to, weight: Math.min(3.5, 1 + Math.log2(l.count) * 0.5) })),
        ...map.services.flatMap((s) => s.usedBy.map((from) => ({ from, to: serviceId(s.name) }))),
      ],
    };
  }, [map]);

  const legend = (
    [['pill', 'Starts here'], ['box', 'Code'], ['store', 'Data'], ['dashed', 'Outside service']] as Array<[Shape, string]>
  ).filter(([shape]) => nodes.some((n) => n.shape === shape));

  const group = map.groups.find((g) => g.id === selected);
  const service = map.services.find((s) => serviceId(s.name) === selected);
  const uses = [
    ...map.links.filter((l) => l.from === selected).map((l) => ({ id: l.to, label: nameOf(l.to), note: plural(l.count, 'import') })),
    ...map.services.filter((s) => selected !== null && s.usedBy.includes(selected)).map((s) => ({ id: serviceId(s.name), label: s.name })),
  ];
  const usedBy = map.links
    .filter((l) => l.to === selected)
    .map((l) => ({ id: l.from, label: nameOf(l.from), note: plural(l.count, 'import') }));

  return (
    <>
      <p className="mb-5 max-w-[68ch] text-[15px] leading-7 text-muted">
        Drawn from the imports in {plural(map.filesRead, 'source file')}, not by AI. An arrow points to the code being used, and a
        thicker one means more imports.
        {map.hiddenLinks > 0 && ` ${plural(map.hiddenLinks, 'weaker link')} left out.`}
      </p>
      <Chart
        label="Map of which parts of the code use each other"
        nodes={nodes}
        edges={edges}
        direction="LR"
        selected={selected}
        onSelect={setSelected}
        legend={legend}
      />
      <Detail empty="Select a box to see its files and what it connects to.">
        {group && (
          <>
            <h3 className="break-all font-mono text-sm">{nameOf(group.id)}</h3>
            <Jump title="Uses" items={uses} onSelect={setSelected} />
            <Jump title="Used by" items={usedBy} onSelect={setSelected} />
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
              {group.files.slice(0, SHOWN).map((p) => (
                <FileLink key={p} repo={repo} path={p} />
              ))}
              {group.files.length > SHOWN && <span className="text-xs text-faint">and {group.files.length - SHOWN} more</span>}
            </div>
          </>
        )}
        {service && (
          <>
            <h3 className="text-[15px] font-medium">{service.name}</h3>
            <Jump title="Used by" items={service.usedBy.map((id) => ({ id, label: nameOf(id) }))} onSelect={setSelected} />
          </>
        )}
      </Detail>

      {map.hubs.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-medium">Files the rest depends on most</h3>
          <ul>
            {map.hubs.map((h) => (
              <li key={h.path} className="flex items-center gap-4 border-b border-line py-2">
                <span className="min-w-0 flex-1">
                  <FileLink repo={repo} path={h.path} />
                </span>
                <span aria-hidden className="hidden h-1 w-28 overflow-hidden rounded-full bg-white/[0.06] sm:block">
                  <span className="block h-full rounded-full bg-muted" style={{ width: `${(h.usedBy / map.hubs[0].usedBy) * 100}%` }} />
                </span>
                <span className="data w-24 flex-shrink-0 text-right text-xs text-faint">{plural(h.usedBy, 'import')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
