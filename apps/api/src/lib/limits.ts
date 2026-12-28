import type { NextFunction, Request, Response } from 'express';
import { digest, hit } from './kv';

const WINDOW_MS = 60_000;

/** Allows `max` requests a minute for whatever `keyOf` returns, and answers 429 after that. */
export const limitPerMinute =
  (name: string, max: number, keyOf: (req: Request, res: Response) => string) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const { count, resetMs } = await hit(`limit:${name}:${digest(keyOf(req, res))}`, WINDOW_MS);
    if (count <= max) return next();
    res.set('Retry-After', String(Math.max(1, Math.ceil(resetMs / 1000))));
    res.status(429).json({ error: 'Too many requests. Wait a moment and try again.' });
  };
