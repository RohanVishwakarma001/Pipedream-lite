import http from 'http';
import { createAdapter } from '@socket.io/redis-adapter';
import { CLIENT_URL } from './lib/env';
import { createApp } from './app';
import { log } from './lib/log';
import { startLatencyReports } from './lib/metrics';
import { prisma } from './lib/prisma';
import { closeQueues } from './lib/queue';
import { redis } from './lib/redis';
import { initSocket } from './lib/socket';
import { startGuideWorker } from './workers/guideWorker';
import { startPipelineWorker } from './workers/pipelineWorker';

const PORT = parseInt(process.env.PORT || '4000');
const httpServer = http.createServer(createApp());
// How long a client may take to send its request.
httpServer.requestTimeout = 30_000;

// Live updates go through Redis: a run may execute on a different server from the one a browser is connected to.
const subscriber = redis.duplicate();
subscriber.on('error', () => {}); // `redis` reports the same outage
const io = initSocket(httpServer, CLIENT_URL, createAdapter(redis, subscriber));

const workers = [startPipelineWorker(), startGuideWorker()];
startLatencyReports();

httpServer.listen(PORT, () => log.info({ port: PORT }, 'listening'));

/** Stops taking work and finishes what is in progress, so a deploy doesn't cut runs off. */
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  log.info('stopping');
  setTimeout(() => process.exit(1), 25_000).unref();
  // Closing Socket.io closes the HTTP server too. Requests being answered still need the queue and the
  // database, so those wait until the last one is done.
  const requestsDone = new Promise<void>((resolve) => void io.close(() => resolve()));
  await Promise.allSettled([requestsDone, ...workers.map((w) => w.close())]);
  await closeQueues();
  await prisma.$disconnect();
  process.exit(0);
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
