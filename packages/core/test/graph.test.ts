import { describe, expect, it } from 'vitest';
import { hasCycle, planNext, topologicalSort, type Graph, type StepState, type StepStatus } from '../src/index';

/** "a>b a>c:true" → edges; nodes come from the edges. `continueOn` lists nodes with onError: 'continue'. */
function graph(spec: string, continueOn: string[] = []): Graph {
  const edges = spec.split(' ').map((part, i) => {
    const [, source, target, handle] = /^(\w+)>(\w+)(?::(\w+))?$/.exec(part)!;
    return { id: `e${i}`, source: source!, target: target!, sourceHandle: handle ?? null };
  });
  const ids = [...new Set(edges.flatMap((e) => [e.source, e.target]))];
  return {
    schemaVersion: 1, edges,
    nodes: ids.map((id) => ({
      id, key: id, type: 'x.y', name: id, config: {}, position: { x: 0, y: 0 },
      ...(continueOn.includes(id) ? { onError: 'continue' as const } : {}),
    })),
  };
}

const steps = (s: Record<string, StepStatus | [StepStatus, string]>) =>
  new Map<string, StepState>(Object.entries(s).map(([id, v]) =>
    [id, Array.isArray(v) ? { status: v[0], branch: v[1] } : { status: v, branch: null }]));

describe('topologicalSort / hasCycle', () => {
  it('orders parents before children and detects cycles', () => {
    expect(topologicalSort(['c', 'b', 'a'], [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }])).toEqual(['a', 'b', 'c']);
    expect(hasCycle(['a', 'b'], [{ source: 'a', target: 'b' }])).toBe(false);
    expect(hasCycle(['a', 'b'], [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }])).toBe(true);
    expect(hasCycle(['a'], [{ source: 'a', target: 'a' }])).toBe(true);
  });
});

describe('planNext', () => {
  it('runs steps one after another', () => {
    const g = graph('t>a a>b');
    expect(planNext(g, steps({ t: 'succeeded' }))).toEqual({ ready: ['a'], skipped: [] });
    expect(planNext(g, steps({ t: 'succeeded', a: 'running' }))).toEqual({ ready: [], skipped: [] });
    expect(planNext(g, steps({ t: 'succeeded', a: 'succeeded' }))).toEqual({ ready: ['b'], skipped: [] });
  });

  it('starts parallel branches together and joins once all are done', () => {
    const g = graph('t>a t>b a>join b>join');
    expect(planNext(g, steps({ t: 'succeeded' })).ready).toEqual(['a', 'b']);
    expect(planNext(g, steps({ t: 'succeeded', a: 'succeeded', b: 'waiting' })).ready).toEqual([]);
    expect(planNext(g, steps({ t: 'succeeded', a: 'succeeded', b: 'succeeded' })).ready).toEqual(['join']);
  });

  it('follows the taken branch and skips the other all the way down', () => {
    const g = graph('t>f f>yes:true f>no:false no>no2');
    expect(planNext(g, steps({ t: 'succeeded', f: ['succeeded', 'true'] }))).toEqual({ ready: ['yes'], skipped: ['no', 'no2'] });
  });

  it('runs a join after an if/else, because one path is active', () => {
    const g = graph('t>f f>yes:true f>no:false yes>join no>join');
    expect(planNext(g, steps({ t: 'succeeded', f: ['succeeded', 'false'], yes: 'skipped', no: 'succeeded' })).ready).toEqual(['join']);
  });

  it('skips a join when every path into it was skipped', () => {
    const g = graph('t>f f>a:true f>b:true a>join b>join');
    expect(planNext(g, steps({ t: 'succeeded', f: ['succeeded', 'false'] }))).toEqual({ ready: [], skipped: ['a', 'b', 'join'] });
  });

  it('continues past a failure only when told to', () => {
    expect(planNext(graph('t>a a>b'), steps({ t: 'succeeded', a: 'failed' }))).toEqual({ ready: [], skipped: ['b'] });
    expect(planNext(graph('t>a a>b', ['a']), steps({ t: 'succeeded', a: 'failed' })).ready).toEqual(['b']);
  });

  it('never plans a node that already has a state', () => {
    const g = graph('t>a a>b');
    expect(planNext(g, steps({ t: 'succeeded', a: 'succeeded', b: 'queued' }))).toEqual({ ready: [], skipped: [] });
  });
});
