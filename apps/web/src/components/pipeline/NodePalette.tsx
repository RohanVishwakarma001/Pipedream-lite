'use client';

import { useState } from 'react';
import { GripVertical, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SlidingPill } from '@/components/motion-primitives';
import { NodeGlyph } from '@/components/ui/Monogram';

export const NODE_DEFINITIONS = [
  {
    type: 'webhook_trigger',
    label: 'Webhook Trigger',
    category: 'Triggers',
    description: 'Starts a run when a request arrives',
    defaultConfig: { method: 'POST' },
  },
  {
    type: 'http_request',
    label: 'HTTP Request',
    category: 'Actions',
    description: 'Call WhatsApp, Shiprocket or any API',
    defaultConfig: { httpMethod: 'GET', url: '', timeout: 10000, retries: 0 },
  },
  {
    type: 'transform',
    label: 'Transform',
    category: 'Logic',
    description: 'Reshape data with JS or a JSON template',
    defaultConfig: { mode: 'js', code: 'return input;' },
  },
  {
    type: 'filter',
    label: 'Filter / Branch',
    category: 'Logic',
    description: 'Split the flow on true or false',
    defaultConfig: { condition: 'return input.body !== undefined;' },
  },
  {
    type: 'delay',
    label: 'Delay',
    category: 'Utilities',
    description: 'Wait before the next step',
    defaultConfig: { delayMs: 1000 },
  },
  {
    type: 'slack_notify',
    label: 'Slack Notify',
    category: 'Actions',
    description: 'Send a message to a Slack channel',
    defaultConfig: { webhookUrl: '', slackMessage: '{{input.body}}' },
  },
  {
    type: 'log',
    label: 'Log',
    category: 'Utilities',
    description: 'Write a value to the run log',
    defaultConfig: { message: '{{input}}', level: 'info' },
  },
  {
    type: 'email',
    label: 'Send Email',
    category: 'Actions',
    description: 'Send an email notification',
    defaultConfig: { to: '', subject: '', emailBody: '' },
  },
] as const;

const CATEGORIES = ['Triggers', 'Actions', 'Logic', 'Utilities'];

interface NodePaletteProps {
  onAddNode: (type: string, label: string, defaultConfig: Record<string, unknown>) => void;
}

export function NodePalette({ onAddNode }: NodePaletteProps) {
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<string | null>(null);

  const filtered = NODE_DEFINITIONS.filter((n) => {
    const matchSearch =
      !search ||
      n.label.toLowerCase().includes(search.toLowerCase()) ||
      n.description.toLowerCase().includes(search.toLowerCase());
    const matchCat = !activeCategory || n.category === activeCategory;
    return matchSearch && matchCat;
  });

  const onDragStart = (e: React.DragEvent, type: string) => {
    e.dataTransfer.setData('application/reactflow', type);
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="flex h-full flex-col border-r border-line bg-surface">
      <div className="border-b border-line p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            type="text"
            aria-label="Search steps"
            placeholder="Search steps"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="field h-8 py-0 pl-8"
          />
        </div>
        <div role="group" aria-label="Filter steps" className="-mx-1 mt-2 flex">
          {[null, ...CATEGORIES].map((cat) => (
            <button
              key={cat ?? 'all'}
              type="button"
              aria-pressed={activeCategory === cat}
              onClick={() => setActiveCategory(cat)}
              className={cn(
                'relative h-7 rounded-md px-1.5 text-2xs transition-colors duration-150 ease-swift',
                activeCategory === cat ? 'text-fg' : 'text-faint hover:text-fg'
              )}
            >
              {activeCategory === cat && <SlidingPill id="palette-category" />}
              <span className="relative">{cat ?? 'All'}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain p-1.5">
        {filtered.map((node) => {
          const add = () => onAddNode(node.type, node.label, { ...node.defaultConfig });
          return (
            // A div, because Firefox won't start a drag from a <button>.
            <div
              key={node.type}
              role="button"
              tabIndex={0}
              draggable
              onDragStart={(e) => onDragStart(e, node.type)}
              onClick={add}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  add();
                }
              }}
              className="group flex cursor-grab items-center gap-2.5 rounded-lg border border-transparent p-2 transition-colors duration-150 ease-swift hover:border-line hover:bg-white/[0.04] focus-visible:-outline-offset-2 active:cursor-grabbing active:bg-white/[0.07]"
            >
              <NodeGlyph type={node.type} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium leading-tight">{node.label}</div>
                <div className="mt-0.5 text-2xs leading-snug text-faint">{node.description}</div>
              </div>
              <GripVertical className="h-3.5 w-3.5 flex-shrink-0 text-faint opacity-0 transition-opacity duration-150 ease-swift group-hover:opacity-100" />
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="py-8 text-center text-xs text-muted">No steps match that search.</div>
        )}
      </div>

      <div className="border-t border-line px-3 py-2 text-2xs text-faint">
        Drag onto the canvas, or click to add.
      </div>
    </div>
  );
}
