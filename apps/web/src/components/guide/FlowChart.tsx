'use client';

import { useMemo, useState } from 'react';
import type { GuideFlowchart } from '@/types';
import { Chart, type Shape } from './Chart';
import { Detail, Jump } from './Detail';
import { Files, type Repo } from './parts';

const SHAPE: Record<GuideFlowchart['nodes'][number]['kind'], Shape> = {
  start: 'pill', end: 'pill', step: 'box', decision: 'decision', data: 'store', external: 'dashed',
};
const LEGEND: Array<[Shape, string]> = [
  ['pill', 'Start or end'], ['box', 'Step'], ['decision', 'Decision'], ['store', 'Stored data'], ['dashed', 'Outside service'],
];

export function FlowChart({ repo, data }: { repo: Repo; data: GuideFlowchart }) {
  const [selected, setSelected] = useState<string | null>(null);
  const nodes = useMemo(
    () => data.nodes.map((n) => ({ id: n.id, label: n.label, shape: SHAPE[n.kind], strong: n.kind === 'start' })),
    [data]
  );
  const legend = LEGEND.filter(([shape]) => nodes.some((n) => n.shape === shape));
  const node = data.nodes.find((n) => n.id === selected);
  const labelOf = (id: string) => data.nodes.find((n) => n.id === id)?.label ?? id;
  const ways = data.edges.filter((e) => e.from === selected);

  return (
    <>
      <Chart
        label="Flow chart of the main path through the code"
        nodes={nodes}
        edges={data.edges}
        direction="TB"
        selected={selected}
        onSelect={setSelected}
        legend={legend}
      />
      <Detail empty="Select a box to see the code behind it.">
        {node && (
          <>
            <h3 className="text-[15px] font-medium">{node.label}</h3>
            <Jump title="Then" items={ways.map((w) => ({ id: w.to, label: labelOf(w.to), note: w.label }))} onSelect={setSelected} />
            <Files repo={repo} paths={node.files} />
          </>
        )}
      </Detail>
    </>
  );
}
