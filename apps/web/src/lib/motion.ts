import type { Transition, Variants } from 'framer-motion';

export const EASE = [0.22, 1, 0.36, 1] as const;

/** Buttons, pills, anything that answers a click. */
export const SPRING: Transition = { type: 'spring', stiffness: 520, damping: 38, mass: 0.8 };

/** Panels and drawers: more mass, no visible bounce. */
export const PANEL: Transition = { type: 'spring', stiffness: 380, damping: 40 };

export const staggerParent: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06 } },
};

export const staggerChild: Variants = {
  hidden: { opacity: 0, y: 16, filter: 'blur(4px)' },
  show: {
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: { duration: 0.55, ease: EASE },
    // A leftover filter would trap fixed children and blur text on some GPUs.
    transitionEnd: { filter: 'none' },
  },
};
