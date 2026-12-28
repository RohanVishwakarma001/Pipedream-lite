import { delay } from './core/delay';
import { filter } from './core/filter';
import { httpRequest } from './core/http';
import { webhook } from './core/webhook';
import type { ActionNode, IntegrationNode, TriggerNode } from './types';

/** Every available node. Adding an app means adding its nodes here. */
const nodes: readonly IntegrationNode[] = [webhook, httpRequest, filter, delay];

export interface Registry {
  getTrigger(type: string): TriggerNode | undefined;
  getAction(type: string): ActionNode | undefined;
}

export function createRegistry(list: readonly IntegrationNode[]): Registry {
  const byType = new Map(list.map((node) => [node.type as string, node]));
  if (byType.size !== list.length) throw new Error('Two integration nodes share a type');
  return {
    getTrigger: (type) => { const n = byType.get(type); return n?.kind === 'trigger' ? n : undefined; },
    getAction: (type) => { const n = byType.get(type); return n?.kind === 'action' ? n : undefined; },
  };
}

export const registry = createRegistry(nodes);
