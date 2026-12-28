'use client';

import { forwardRef, useEffect, useRef, useState } from 'react';
import Link, { type LinkProps } from 'next/link';
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type HTMLMotionProps,
} from 'framer-motion';
import { Check, Copy } from 'lucide-react';
import { cn, copyToClipboard } from '@/lib/utils';
import { EASE, SPRING, staggerChild, staggerParent } from '@/lib/motion';

/* ---------------------------------------------------------------- Entry */

export function Stagger({ children, ...props }: HTMLMotionProps<'div'>) {
  return (
    <motion.div variants={staggerParent} initial="hidden" animate="show" {...props}>
      {children}
    </motion.div>
  );
}

export function StaggerItem({ children, ...props }: HTMLMotionProps<'div'>) {
  return (
    <motion.div variants={staggerChild} {...props}>
      {children}
    </motion.div>
  );
}

/* ------------------------------------------------------------ Spotlight */

/**
 * A surface that lights up under the cursor. Position lives in motion values,
 * so moving the pointer never re-renders React.
 */
export function Spotlight({
  children,
  className,
  radius = 320,
  border = true,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { radius?: number; border?: boolean }) {
  const x = useMotionValue(-radius);
  const y = useMotionValue(-radius);
  const surface = useMotionTemplate`radial-gradient(${radius}px circle at ${x}px ${y}px, rgba(255,255,255,0.045), transparent 70%)`;
  const edge = useMotionTemplate`radial-gradient(${radius * 0.7}px circle at ${x}px ${y}px, rgba(255,255,255,0.32), transparent 70%)`;

  return (
    <div
      {...props}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        x.set(e.clientX - r.left);
        y.set(e.clientY - r.top);
      }}
      className={cn('group/spot relative', className)}
    >
      <motion.div
        aria-hidden
        style={{ background: surface }}
        className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 transition-opacity duration-200 ease-swift group-hover/spot:opacity-100"
      />
      {border && (
        <motion.div
          aria-hidden
          style={{ background: edge }}
          className="mask-border pointer-events-none absolute -inset-px rounded-[inherit] opacity-0 transition-opacity duration-200 ease-swift group-hover/spot:opacity-100"
        />
      )}
      {children}
    </div>
  );
}

/* -------------------------------------------------------------- Buttons */

const buttonBase =
  'relative inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium ' +
  'transition-[background-color,border-color,color,opacity] duration-150 ease-swift ' +
  'disabled:cursor-not-allowed disabled:opacity-40';

const buttonVariants = {
  primary:
    'bg-fg text-canvas hover:bg-white shadow-[inset_0_-1px_0_0_rgba(0,0,0,0.18)] disabled:hover:bg-fg',
  secondary:
    'border border-line bg-raised text-fg shadow-highlight hover:border-line-strong hover:bg-[#1F1F23]',
  ghost: 'text-muted hover:bg-white/[0.06] hover:text-fg',
  danger:
    'border border-failed/30 bg-failed/10 text-failed-soft hover:border-failed/50 hover:bg-failed/20',
} as const;

const buttonSizes = {
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3.5 text-sm',
  icon: 'h-8 w-8 text-xs',
} as const;

interface ButtonStyle {
  variant?: keyof typeof buttonVariants;
  size?: keyof typeof buttonSizes;
}

export const Button = forwardRef<HTMLButtonElement, HTMLMotionProps<'button'> & ButtonStyle>(
  function Button({ variant = 'secondary', size = 'sm', className, disabled, ...props }, ref) {
    return (
      <motion.button
        ref={ref}
        type="button"
        disabled={disabled}
        whileTap={disabled ? undefined : { scale: 0.97 }}
        transition={SPRING}
        className={cn(buttonBase, buttonVariants[variant], buttonSizes[size], className)}
        {...props}
      />
    );
  }
);

const MotionLink = motion(Link);

export function ButtonLink({
  variant = 'secondary',
  size = 'sm',
  className,
  ...props
}: LinkProps &
  ButtonStyle & {
    className?: string;
    children: React.ReactNode;
    'aria-label'?: string;
    onClick?: () => void;
  }) {
  return (
    <MotionLink
      whileTap={{ scale: 0.97 }}
      transition={SPRING}
      className={cn(buttonBase, buttonVariants[variant], buttonSizes[size], className)}
      {...props}
    />
  );
}

/** Pulls its child a few pixels toward a mouse. Ignores touch and reduced motion. */
export function Magnetic({
  children,
  strength = 0.18,
  className,
}: {
  children: React.ReactNode;
  strength?: number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const x = useSpring(0, { stiffness: 260, damping: 18, mass: 0.4 });
  const y = useSpring(0, { stiffness: 260, damping: 18, mass: 0.4 });

  return (
    <motion.div
      style={{ x, y }}
      onPointerMove={(e) => {
        if (reduced || e.pointerType !== 'mouse') return;
        const r = e.currentTarget.getBoundingClientRect();
        x.set((e.clientX - r.left - r.width / 2) * strength);
        y.set((e.clientY - r.top - r.height / 2) * strength);
      }}
      onPointerLeave={() => {
        x.set(0);
        y.set(0);
      }}
      className={cn('inline-flex', className)}
    >
      {children}
    </motion.div>
  );
}

/* ----------------------------------------------------------- Indicators */

/** Render inside the active tab or link. Items sharing an `id` pass the pill between them. */
export function SlidingPill({ id, className }: { id: string; className?: string }) {
  return (
    <motion.span
      layoutId={id}
      aria-hidden
      transition={SPRING}
      style={{ borderRadius: 6 }}
      className={cn(
        'absolute inset-0 border border-line bg-white/[0.07] shadow-highlight',
        className
      )}
    />
  );
}

export function PulseDot({
  tone = 'live',
  ping = true,
  className,
}: {
  tone?: 'live' | 'queued' | 'failed' | 'idle';
  ping?: boolean;
  className?: string;
}) {
  const color = {
    live: 'bg-live',
    queued: 'bg-queued',
    failed: 'bg-failed',
    idle: 'bg-zinc-600',
  }[tone];
  return (
    <span aria-hidden className={cn('relative inline-flex h-2 w-2 flex-shrink-0', className)}>
      {ping && (
        <span className={cn('absolute inset-0 animate-ping rounded-full opacity-60', color)} />
      )}
      <span className={cn('relative h-2 w-2 rounded-full', color)} />
    </span>
  );
}

/* ------------------------------------------------------------- Keyboard */

/** "⌘" on Apple devices, "Ctrl" elsewhere. Settles after mount so server and client HTML match. */
export function useModKey() {
  const [mod, setMod] = useState('⌘');
  useEffect(() => {
    if (!/Mac|iPhone|iPad/.test(navigator.platform)) setMod('Ctrl');
  }, []);
  return mod;
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border px-1 font-sans text-[11px] leading-none',
        'border-line bg-white/[0.05] text-faint shadow-[inset_0_-1px_0_0_rgba(255,255,255,0.06)]',
        className
      )}
    >
      {children}
    </kbd>
  );
}

/* ----------------------------------------------------------------- Copy */

/** The Copy glyph becomes a tick. Controlled, so the caller keeps its own copy handler. */
export function CopyGlyph({ copied, className }: { copied: boolean; className?: string }) {
  return (
    <span className={cn('relative inline-flex h-3.5 w-3.5 flex-shrink-0', className)}>
      <AnimatePresence initial={false}>
        <motion.span
          key={copied ? 'check' : 'copy'}
          initial={{ opacity: 0, scale: 0.5 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.5 }}
          transition={SPRING}
          className="absolute inset-0"
        >
          {copied ? (
            <Check className="h-full w-full text-live" strokeWidth={2.5} />
          ) : (
            <Copy className="h-full w-full" />
          )}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export function CopyButton({
  text,
  label,
  className,
}: {
  text: string;
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn('h-7 w-7', className)}
      aria-label={copied ? 'Copied' : label}
      title={label}
      onClick={() => {
        copyToClipboard(text);
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
      }}
    >
      <CopyGlyph copied={copied} />
    </Button>
  );
}

/* --------------------------------------------------------------- Reveal */

/** Height reveal for drawers. The content keeps its own padding. */
export function Collapse({
  open,
  children,
  className,
}: {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.32, ease: EASE }}
          className={cn('overflow-hidden', className)}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
