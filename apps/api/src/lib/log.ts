import { pino } from 'pino';

/**
 * Only these fields of an error are logged. Redis errors also carry the command that failed, and
 * for a rejected login that includes the password.
 */
export function describeError(err: unknown) {
  if (!(err instanceof Error)) return err;
  const { type, message, stack } = pino.stdSerializers.err(err);
  return { type, message, stack, code: (err as { code?: unknown }).code };
}

/** One JSON object per line. Never pass it webhook keys, cookies, tickets or request bodies. */
export const log = pino({
  name: 'api',
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  serializers: { err: describeError },
});
