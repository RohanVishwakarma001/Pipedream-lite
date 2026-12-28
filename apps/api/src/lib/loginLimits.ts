import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { digest, forget, hit } from './kv';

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

const keyFor = (email: string) => `login:${digest(email.trim().toLowerCase())}`;

/** Counts a login attempt. False means this account has had too many failures lately. */
export async function allowLogin(email: string): Promise<boolean> {
  return (await hit(keyFor(email), WINDOW_MS)).count <= MAX_FAILURES;
}

/** Keeps trying if Redis is down, or the old failures could lock the account out once it is back. */
export const loginSucceeded = (email: string) => forget(keyFor(email), WINDOW_MS);
