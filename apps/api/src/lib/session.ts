import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from './auth';
import { REQUESTS_PER_MINUTE } from './env';
import { limitPerMinute } from './limits';
import { log } from './log';

/** Rejects anyone without a valid session. Puts the user's id in `res.locals.userId`. */
export async function requireUser(req: Request, res: Response, next: NextFunction) {
  try {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) return res.status(401).json({ error: 'Log in to continue' });
    res.locals.userId = session.user.id;
    next();
  } catch (err) {
    log.error({ err }, 'could not read the session');
    res.status(500).json({ error: 'Could not check your session' });
  }
}

/** Goes after `requireUser`. */
export const limitUser = limitPerMinute('user', REQUESTS_PER_MINUTE, (_req, res) => res.locals.userId);
