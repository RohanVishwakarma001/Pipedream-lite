'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { LucideIcon } from 'lucide-react';

export interface CommandAction {
  id: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  keys?: string[];
  hint?: string;
  disabled?: boolean;
}

interface CommandState {
  open: boolean;
  setOpen: (open: boolean) => void;
  getPageActions: () => CommandAction[];
  setPageActions: (actions: CommandAction[]) => void;
}

const CommandContext = createContext<CommandState | null>(null);

export function CommandProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // A ref, not state: pages re-register on every render, and only an open palette reads it.
  const actions = useRef<CommandAction[]>([]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const getPageActions = useCallback(() => actions.current, []);
  const setPageActions = useCallback((next: CommandAction[]) => {
    actions.current = next;
  }, []);

  const value = useMemo(
    () => ({ open, setOpen, getPageActions, setPageActions }),
    [open, getPageActions, setPageActions]
  );
  return <CommandContext.Provider value={value}>{children}</CommandContext.Provider>;
}

export function useCommand() {
  const ctx = useContext(CommandContext);
  if (!ctx) throw new Error('useCommand must be used inside CommandProvider');
  return ctx;
}

/** Adds the current page's actions to the command palette while it is mounted. */
export function useCommandActions(actions: CommandAction[]) {
  const { setPageActions } = useCommand();
  useEffect(() => {
    setPageActions(actions);
  });
  useEffect(() => () => setPageActions([]), [setPageActions]);
}
