'use client';

import { useCurrentSection } from '@/hooks/useCurrentSection';
import { cn } from '@/lib/utils';

export function Contents({ sections }: { sections: ReadonlyArray<readonly [id: string, label: string]> }) {
  const current = useCurrentSection(sections.map(([id]) => id).join(' '));
  return (
    <nav aria-label="On this page" className="sticky top-14 hidden max-h-[calc(100dvh-3.5rem)] overflow-y-auto py-14 lg:block">
      <ul className="border-l border-line text-sm">
        {sections.map(([id, label]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={current === id ? 'location' : undefined}
              className={cn(
                '-ml-px block border-l py-1.5 pl-4 transition-colors duration-150 ease-swift',
                current === id ? 'border-fg text-fg' : 'border-transparent text-muted hover:text-fg'
              )}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
