'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import useSWR from 'swr';
import { motion, MotionConfig } from 'framer-motion';
import { BookOpen, LayoutList, LogOut, Menu, PanelLeft, Plus, Search, type LucideIcon } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { PANEL } from '@/lib/motion';
import { logOut, useUser } from '@/lib/auth';
import type { Pipeline } from '@/types';
import { Button, Kbd, PulseDot, SlidingPill, useModKey } from '@/components/motion-primitives';
import { Mark } from '@/components/ui/Mark';
import { Modal } from '@/components/ui/Modal';
import { CommandPalette } from './CommandPalette';
import { CommandProvider, useCommand } from './command-context';

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <CommandProvider>
        <Shell>{children}</Shell>
      </CommandProvider>
    </MotionConfig>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { setOpen: setPaletteOpen } = useCommand();
  const mod = useModKey();
  const isEditor = /^\/pipelines\/(?!new$)[^/]+$/.test(pathname);

  // Same key as the pipelines page, so SWR shares one cache and one request.
  const { data: pipelines, mutate } = useSWR<Pipeline[]>('pipelines', () => api.pipelines.list());

  // The editor needs the width, so it starts as a rail. Each mode remembers its own choice.
  const mode = isEditor ? 'editor' : 'home';
  const [collapsed, setCollapsed] = useState({ home: false, editor: true });
  const [drawer, setDrawer] = useState(false);
  const rail = collapsed[mode];

  useEffect(() => {
    try {
      const saved = localStorage.getItem('sidebar');
      if (saved) setCollapsed((c) => ({ ...c, ...JSON.parse(saved) }));
    } catch {}
  }, []);

  // The shell outlives page changes, so refresh the list when the route moves on (e.g. after a create).
  const lastPath = useRef(pathname);
  useEffect(() => {
    setDrawer(false);
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      mutate();
    }
  }, [pathname, mutate]);

  const toggleSidebar = useCallback(() => {
    if (window.matchMedia('(max-width: 767px)').matches) {
      setDrawer((d) => !d);
      return;
    }
    setCollapsed((c) => {
      const next = { ...c, [mode]: !c[mode] };
      try {
        localStorage.setItem('sidebar', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [mode]);

  const section = pathname.startsWith('/guides')
    ? { href: '/guides', label: 'Codebase guides' }
    : { href: '/pipelines', label: 'Pipelines' };
  const current = pipelines?.find((p) => pathname.split('/')[2] === p.id);

  return (
    <div className="flex h-dvh overflow-hidden bg-canvas">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-fg px-3 py-2 text-canvas focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>

      <motion.aside
        initial={false}
        animate={{ width: rail ? 56 : 232 }}
        transition={PANEL}
        className="hidden flex-shrink-0 overflow-hidden border-r border-line bg-well md:block"
      >
        <SidebarNav id="desktop" rail={rail} pathname={pathname} pipelines={pipelines} />
      </motion.aside>

      <Modal
        open={drawer}
        onClose={() => setDrawer(false)}
        label="Navigation"
        from="left"
        className="h-full w-[264px] border-r border-line bg-well"
      >
        <SidebarNav id="drawer" rail={false} pathname={pathname} pipelines={pipelines} />
      </Modal>

      <div className="relative h-full min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
        <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-[#09090B]/70 px-3 backdrop-blur-md sm:px-4">
          <Button
            variant="ghost"
            size="icon"
            aria-label={rail ? 'Expand sidebar' : 'Toggle sidebar'}
            onClick={toggleSidebar}
            className="-ml-1"
          >
            <PanelLeft className="hidden h-4 w-4 md:block" strokeWidth={1.75} />
            <Menu className="h-4 w-4 md:hidden" strokeWidth={1.75} />
          </Button>

          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
            <Link
              href={section.href}
              className={cn(
                'whitespace-nowrap rounded transition-colors duration-150 ease-swift hover:text-fg',
                pathname === section.href ? 'text-fg' : 'text-muted'
              )}
            >
              {section.label}
            </Link>
            {pathname !== section.href && (
              <>
                <span aria-hidden className="text-faint">
                  /
                </span>
                <span aria-current="page" className="truncate text-fg">
                  {section.href === '/guides'
                    ? 'Guide'
                    : pathname === '/pipelines/new'
                      ? 'New'
                      : current?.name ?? 'Editor'}
                </span>
              </>
            )}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {/* A new tab, so reading the docs doesn't lose unsaved changes in the editor. */}
            <Link
              href="/docs"
              target="_blank"
              aria-label="Docs, opens in a new tab"
              className="flex h-8 items-center rounded-md px-2 text-sm text-muted transition-colors duration-150 ease-swift hover:text-fg"
            >
              Docs
            </Link>
            <Button
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command palette"
              className="w-8 px-0 font-normal text-muted sm:w-auto sm:min-w-[208px] sm:justify-start sm:px-2.5"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden flex-1 text-left sm:inline">Search or run a command</span>
              <span className="hidden gap-1 sm:flex">
                <Kbd>{mod}</Kbd>
                <Kbd>K</Kbd>
              </span>
            </Button>
          </div>
        </header>

        <main id="main" tabIndex={-1} className="focus:outline-none">
          {children}
        </main>
      </div>

      <CommandPalette pipelines={pipelines} onToggleSidebar={toggleSidebar} />
    </div>
  );
}

function SidebarNav({
  id,
  rail,
  pathname,
  pipelines,
}: {
  id: string;
  rail: boolean;
  pathname: string;
  pipelines?: Pipeline[];
}) {
  return (
    <div className="flex h-full flex-col">
      <Link
        href="/pipelines"
        aria-label="Pipedream-lite home"
        className="flex h-12 flex-shrink-0 items-center gap-2.5 border-b border-line px-4 focus-visible:-outline-offset-2"
      >
        <Mark />
        {!rail && (
          <span className="whitespace-nowrap text-sm font-semibold tracking-[-0.02em]">
            Pipedream-lite
          </span>
        )}
      </Link>

      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col p-2">
        <NavItem id={id} rail={rail} href="/pipelines" icon={LayoutList} active={pathname === '/pipelines'}>
          Pipelines
        </NavItem>
        <NavItem id={id} rail={rail} href="/pipelines/new" icon={Plus} active={pathname === '/pipelines/new'}>
          New pipeline
        </NavItem>
        <NavItem id={id} rail={rail} href="/guides" icon={BookOpen} active={pathname.startsWith('/guides')}>
          Codebase guides
        </NavItem>

        {pipelines && pipelines.length > 0 && (
          <div className="no-scrollbar mt-2 min-h-0 flex-1 overflow-y-auto border-t border-line pt-2">
            {!rail && <div className="px-2 pb-1.5 pt-1 text-2xs text-faint">Recently edited</div>}
            {pipelines.slice(0, 12).map((p) => {
              const active = pathname === `/pipelines/${p.id}`;
              const failing = p.lastRun?.status === 'FAILED';
              const running = p.lastRun?.status === 'RUNNING';
              return (
                <Link
                  key={p.id}
                  href={`/pipelines/${p.id}`}
                  title={p.name}
                  aria-label={p.name}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative flex h-8 items-center gap-2.5 rounded-md px-2 text-sm transition-colors duration-150 ease-swift focus-visible:-outline-offset-2',
                    active ? 'text-fg' : 'text-muted hover:text-fg'
                  )}
                >
                  {active && <SlidingPill id={`nav-${id}`} />}
                  <span className="relative flex w-6 flex-shrink-0 justify-center">
                    <PulseDot
                      tone={failing ? 'failed' : p.isDeployed ? 'live' : 'idle'}
                      ping={running}
                    />
                  </span>
                  {!rail && <span className="relative truncate">{p.name}</span>}
                </Link>
              );
            })}
          </div>
        )}
      </nav>

      <AccountRow rail={rail} />
    </div>
  );
}

function AccountRow({ rail }: { rail: boolean }) {
  const user = useUser();
  const [failed, setFailed] = useState(false);
  if (!user) return null;

  return (
    <div
      className={cn(
        'flex flex-shrink-0 items-center gap-2.5 border-t border-line p-2',
        rail && 'justify-center'
      )}
    >
      {!rail && (
        <div className="min-w-0 flex-1 pl-2">
          <div className="truncate text-sm">{user.name || user.email}</div>
          <div className={cn('truncate text-2xs', failed ? 'text-failed-soft' : 'text-faint')}>
            {failed ? 'Couldn’t log out. Try again.' : user.email}
          </div>
        </div>
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label="Log out"
        title={rail ? `Log out ${user.email}` : 'Log out'}
        onClick={() => logOut().catch(() => setFailed(true))}
      >
        <LogOut className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function NavItem({
  id,
  rail,
  href,
  icon: Icon,
  active,
  children,
}: {
  id: string;
  rail: boolean;
  href: string;
  icon: LucideIcon;
  active: boolean;
  children: string;
}) {
  return (
    <Link
      href={href}
      title={rail ? children : undefined}
      aria-label={children}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex h-8 flex-shrink-0 items-center gap-2.5 rounded-md px-2 text-sm transition-colors duration-150 ease-swift focus-visible:-outline-offset-2',
        active ? 'text-fg' : 'text-muted hover:text-fg'
      )}
    >
      {active && <SlidingPill id={`nav-${id}`} />}
      <span className="relative flex w-6 flex-shrink-0 justify-center">
        <Icon className="h-4 w-4" strokeWidth={1.75} />
      </span>
      {!rail && <span className="relative whitespace-nowrap">{children}</span>}
    </Link>
  );
}
