import { sql } from 'drizzle-orm';

// The database clock is the only clock used for scheduling, so servers never need to agree on the time.
export const now = sql`now()`;
export const fromNow = (ms: number) => sql`now() + ${ms}::float8 * interval '1 millisecond'`;
export const ago = (ms: number) => fromNow(-ms);
