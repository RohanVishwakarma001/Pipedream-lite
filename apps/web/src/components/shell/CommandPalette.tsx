'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { BookOpen, HelpCircle, LayoutList, LogOut, PanelLeft, Plus, Search, Workflow } from 'lucide-react';
import type { Pipeline } from '@/types';
import { logOut } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { SPRING } from '@/lib/motion';
import { Modal } from '@/components/ui/Modal';
import { Kbd, PulseDot } from '@/components/motion-primitives';
import { useCommand, type CommandAction } from './command-context';

interface Item extends CommandAction {
  group: string;
  live?: boolean;
}

export function CommandPalette({
  pipelines,
  onToggleSidebar,
}: {
  pipelines?: Pipeline[];
  onToggleSidebar: () => void;
}) {
  const { open, setOpen } = useCommand();
  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      label="Command palette"
      className="mx-auto mt-[12vh] w-[calc(100vw-1.5rem)] max-w-[560px] overflow-hidden rounded-xl border border-line-strong bg-[#111113]/80 shadow-overlay backdrop-blur-xl"
    >
      <PaletteBody pipelines={pipelines} onToggleSidebar={onToggleSidebar} />
    </Modal>
  );
}

function PaletteBody({
  pipelines,
  onToggleSidebar,
}: {
  pipelines?: Pipeline[];
  onToggleSidebar: () => void;
}) {
  const router = useRouter();
  const { setOpen, getPageActions } = useCommand();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      ...getPageActions().map((a) => ({ ...a, group: 'This pipeline' })),
      { id: 'nav-list', group: 'Go to', label: 'All pipelines', icon: LayoutList, run: () => router.push('/pipelines') },
      { id: 'nav-new', group: 'Go to', label: 'New pipeline', icon: Plus, run: () => router.push('/pipelines/new') },
      { id: 'nav-guides', group: 'Go to', label: 'Codebase guides', hint: 'github repository', icon: BookOpen, run: () => router.push('/guides') },
      { id: 'nav-docs', group: 'Go to', label: 'Documentation', hint: 'help docs video', icon: HelpCircle, run: () => router.push('/docs') },
      ...(pipelines ?? []).map((p) => ({
        id: `pipeline-${p.id}`,
        group: 'Pipelines',
        label: p.name,
        hint: p.tags?.join(' '),
        icon: Workflow,
        live: p.isDeployed,
        run: () => router.push(`/pipelines/${p.id}`),
      })),
      { id: 'view-sidebar', group: 'View', label: 'Toggle sidebar', icon: PanelLeft, run: onToggleSidebar },
      { id: 'log-out', group: 'Account', label: 'Log out', icon: LogOut, run: () => void logOut().catch(() => {}) },
    ];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter(
      (i) =>
        !i.disabled &&
        words.every((w) => `${i.label} ${i.group} ${i.hint ?? ''}`.toLowerCase().includes(w))
    );
  }, [getPageActions, onToggleSidebar, pipelines, query, router]);

  const active = Math.min(index, items.length - 1);

  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (item?: Item) => {
    if (!item) return;
    setOpen(false);
    item.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || items.length === 0) return;
    const move = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: items.length - 1 }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      setIndex((move + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(items[active]);
    }
  };

  const groups = Array.from(new Set(items.map((i) => i.group)));

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search className="h-4 w-4 flex-shrink-0 text-faint" />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={items[active] ? `palette-${items[active].id}` : undefined}
          aria-label="Search commands and pipelines"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search pipelines or run a command"
          className="h-12 w-full bg-transparent text-[15px] text-fg placeholder:text-faint focus:outline-none"
        />
        <Kbd>Esc</Kbd>
      </div>

      <div
        ref={listRef}
        id="palette-list"
        role="listbox"
        aria-label="Commands"
        className="max-h-[min(52vh,400px)] overflow-y-auto overscroll-contain p-1.5"
      >
        {groups.map((group) => (
          <div key={group} role="group" aria-label={group} className="pb-1">
            <div className="px-2.5 pb-1 pt-2 text-2xs text-faint">{group}</div>
            {items.map((item, i) => {
              if (item.group !== group) return null;
              const selected = i === active;
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  id={`palette-${item.id}`}
                  role="option"
                  aria-selected={selected}
                  onPointerMove={() => setIndex(i)}
                  onClick={() => choose(item)}
                  className={cn(
                    'relative flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors duration-150 ease-swift',
                    selected ? 'text-fg' : 'text-muted'
                  )}
                >
                  {selected && (
                    <motion.span
                      layoutId="palette-active"
                      transition={SPRING}
                      style={{ borderRadius: 8 }}
                      className="absolute inset-0 bg-white/[0.08] shadow-highlight"
                    />
                  )}
                  <Icon className="relative h-4 w-4 flex-shrink-0" strokeWidth={1.75} />
                  <span className="relative min-w-0 flex-1 truncate">{item.label}</span>
                  {item.live && (
                    <span className="relative flex items-center gap-1.5 text-2xs text-live-soft">
                      <PulseDot ping={false} className="h-1.5 w-1.5 [&>span]:h-1.5 [&>span]:w-1.5" />
                      Live
                    </span>
                  )}
                  {item.keys && (
                    <span className="relative flex gap-1">
                      {item.keys.map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {items.length === 0 && (
          <div className="px-4 py-10 text-center text-sm text-muted">
            Nothing matches “{query}”.
          </div>
        )}
      </div>

      <div className="hidden items-center gap-4 border-t border-line px-4 py-2 text-2xs text-faint sm:flex">
        <span className="flex items-center gap-1.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> Move
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>⏎</Kbd> Run
        </span>
      </div>
    </>
  );
}
