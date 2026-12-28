'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { EASE, PANEL } from '@/lib/motion';
import { Button } from '@/components/motion-primitives';

/**
 * Built on <dialog>.showModal(), so the browser traps focus, makes the page behind inert
 * and closes on Escape. Focus goes back to whatever opened it.
 */
export function Modal({
  open,
  ...props
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: React.ReactNode;
  className?: string;
  from?: 'top' | 'left';
}) {
  return <AnimatePresence>{open && <ModalBody key="modal" {...props} />}</AnimatePresence>;
}

function ModalBody({
  onClose,
  label,
  children,
  className,
  from = 'top',
}: {
  onClose: () => void;
  label: string;
  children: React.ReactNode;
  className?: string;
  from?: 'top' | 'left';
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  const offset = from === 'left' ? { x: '-100%' } : { y: -10, scale: 0.98, opacity: 0 };

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-transparent p-0 text-fg backdrop:bg-transparent"
    >
      <motion.div
        aria-hidden
        onClick={onClose}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: EASE }}
        className="absolute inset-0 bg-black/60"
      />
      <motion.div
        initial={offset}
        animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
        exit={{ ...offset, transition: { duration: 0.16, ease: EASE } }}
        transition={PANEL}
        className={cn('relative', className)}
      >
        {children}
      </motion.div>
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) setError('');
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      label={title}
      className="panel mx-auto mt-[22vh] w-[calc(100vw-2rem)] max-w-sm p-5 shadow-overlay"
    >
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mt-1.5 text-sm text-muted">{body}</p>
      {error && (
        <p role="alert" className="mt-3 text-xs text-failed-soft">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await onConfirm();
              onClose();
            } catch (e: any) {
              setError(e?.message || 'That didn’t work. Try again.');
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
