import { pino } from 'pino';

/** One JSON object per line. Never pass it webhook keys, cookies, tickets or request bodies. */
export const log = pino({
  name: 'api',
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
});
