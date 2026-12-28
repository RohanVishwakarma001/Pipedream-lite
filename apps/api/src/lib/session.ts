import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from './auth';

/** Rejects anyone without a valid session. Puts the user's id in `res.locals.userId`. */
export async function requireUser(req: Request, res: Response, next: NextFunction) {
  try {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) return res.status(401).json({ error: 'Log in to continue' });
    res.locals.userId = session.user.id;
    next();
  } catch (err) {
    console.error('[Auth] Could not read the session:', err);
    res.status(500).json({ error: 'Could not check your session' });
  }
}
