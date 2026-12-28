import { z } from 'zod';
import { defineAction } from '../types';

const UNIT_MS = { seconds: 1_000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;
const MAX_DAYS = 30;

export const delay = defineAction()({
  kind: 'action',
  type: 'core.delay',
  name: 'Delay',
  icon: 'clock',
  description: 'Waits before the next step',
  retrySafety: 'safe',
  billable: false,
  input: z.object({ amount: z.coerce.number().positive(), unit: z.enum(['seconds', 'minutes', 'hours', 'days']) })
    .refine(({ amount, unit }) => amount * UNIT_MS[unit] <= MAX_DAYS * UNIT_MS.days, `The longest delay is ${MAX_DAYS} days`),
  sampleOutput: { waitedUntil: '2026-01-01T00:00:00.000Z' },

  // Measured from when the step became ready, so a crash or redelivery never restarts or shortens the wait.
  async run({ input, queuedAt }) {
    const due = new Date(queuedAt.getTime() + input.amount * UNIT_MS[input.unit]);
    return due.getTime() > Date.now() ? { waitUntil: due } : { output: { waitedUntil: due.toISOString() } };
  },
});
