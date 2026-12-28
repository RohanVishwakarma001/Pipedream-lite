import compression from 'compression';
import express from 'express';
import cors from 'cors';
import { toNodeHandler } from 'better-auth/node';
import { auth } from './lib/auth';
import { CLIENT_URL } from './lib/env';
import { setClientIp } from './lib/loginLimits';
import { trackRequests } from './lib/metrics';
import { limitUser, requireUser } from './lib/session';
import { issueTicket } from './lib/ticket';
import guidesRouter from './routes/guides';
import pipelinesRouter from './routes/pipelines';
import webhooksRouter from './routes/webhooks';

/** The HTTP app on its own: no port, no worker, no socket. Tests mount this. */
export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(trackRequests);
  app.use(cors({ origin: CLIENT_URL, credentials: true }));

  // Better Auth reads the raw body itself, so it has to come before express.json().
  app.all('/api/auth/*', setClientIp, toNodeHandler(auth));

  // Brotli for clients that accept it, otherwise gzip.
  // The cast is for its types, which are written against Express 5.
  app.use(compression() as unknown as express.RequestHandler);
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', ts: new Date().toISOString() });
  });

  app.get('/api/socket-ticket', requireUser, limitUser, (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ ticket: issueTicket(res.locals.userId) });
  });
  app.use('/api/pipelines', pipelinesRouter);
  app.use('/api/guides', guidesRouter);
  app.use('/webhook', webhooksRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}
