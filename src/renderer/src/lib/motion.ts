import type { Transition } from 'motion/react';

/** Layout spring: settles in ~240ms, no visible overshoot. */
export const spring: Transition = { type: 'spring', stiffness: 560, damping: 42, mass: 0.8 };
/** Snappier spring for small things (thumbs, ticks). */
export const springSnap: Transition = { type: 'spring', stiffness: 700, damping: 38, mass: 0.6 };
export const ease = [0.2, 0.8, 0.2, 1] as const;
export const fadeFast: Transition = { duration: 0.12, ease };
export const fade: Transition = { duration: 0.18, ease };

/** Standard list-row insert/remove. */
export const listItem = {
  initial: { opacity: 0, y: -6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, scale: 0.98, transition: fadeFast },
  transition: spring,
} as const;
