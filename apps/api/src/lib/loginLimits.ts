import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

export const CLIENT_IP_HEADER = 'x-client-ip';

/**
 * Tells Better Auth who is calling, for its per-address limits. Requests arrive through the website's
 * proxy and the host's own, so the visitor is the first address listed. Someone calling this server
 * directly can fake that, which is why logins are also limited per account below.
 */
export function setClientIp(req: Request, _res: Response, next: NextFunction) {
  const first = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  req.headers[CLIENT_IP_HEADER] = isIP(first) ? first : (req.socket.remoteAddress ?? '127.0.0.1');
  next();
}

const MAX_FAILURES = 10;
const WINDOW_MS = 5 * 60_000;
const MAX_TRACKED = 10_000;
const attempts = new Map<string, { count: number; resetAt: number }>();

const keyFor = (email: string) => email.trim().toLowerCase();

/** Counts a login attempt. False means this account has had too many failures lately. */
export function allowLogin(email: string, now = Date.now()): boolean {
  const key = keyFor(email);
  const seen = attempts.get(key);
  if (!seen || now >= seen.resetAt) {
    attempts.delete(key);
    // Maps keep insertion order, so this drops the oldest.
    if (attempts.size >= MAX_TRACKED) attempts.delete(attempts.keys().next().value!);
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  seen.count += 1;
  return seen.count <= MAX_FAILURES;
}

export function loginSucceeded(email: string) {
  attempts.delete(keyFor(email));
}
