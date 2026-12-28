import { createHmac, timingSafeEqual } from 'node:crypto';
import { AUTH_SECRET } from './env';

/**
 * The live-log socket connects straight to this server, where the website's cookie isn't sent.
 * A signed-in browser swaps its session for one of these and presents it when it connects.
 */
const TTL_MS = 60_000;

const sign = (payload: string) =>
  createHmac('sha256', AUTH_SECRET).update(`socket-ticket:${payload}`).digest('base64url');

export function issueTicket(userId: string, now = Date.now()): string {
  const payload = `${Buffer.from(userId).toString('base64url')}.${now + TTL_MS}`;
  return `${payload}.${sign(payload)}`;
}

/** Returns the user's id, or null if the ticket is forged, malformed or expired. */
export function readTicket(ticket: unknown, now = Date.now()): string | null {
  if (typeof ticket !== 'string') return null;
  const [user, expires, signature, ...rest] = ticket.split('.');
  if (!user || !expires || !signature || rest.length) return null;

  const expected = Buffer.from(sign(`${user}.${expires}`));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  if (!(Number(expires) > now)) return null;
  return Buffer.from(user, 'base64url').toString();
}
