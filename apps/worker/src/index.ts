import { envFields, parseEnv } from '@app/config';
import { createSecretBox, parseKeyRing } from '@app/crypto';
import { createDb } from '@app/db';
import { createBullQueue, createEngine, startBullWorker } from '@app/engine';
import { createSafeFetch } from '@app/http';
import { registry } from '@app/integrations';
import { pino } from 'pino';

const CONCURRENCY = 20;
const SWEEP_EVERY_MS = 30_000;

const env = parseEnv({
  DATABASE_URL: envFields.DATABASE_URL,
  QUEUE_URL: envFields.QUEUE_URL,
  ENCRYPTION_KEYS: envFields.ENCRYPTION_KEYS,
  ENCRYPTION_CURRENT_KEY: envFields.ENCRYPTION_CURRENT_KEY,
});
const log = pino({ name: 'worker' });
const secrets = createSecretBox(parseKeyRing(env.ENCRYPTION_KEYS, env.ENCRYPTION_CURRENT_KEY));
const { db, close: closeDb } = createDb(env.DATABASE_URL, { max: CONCURRENCY + 5 });
const queue = createBullQueue(env.QUEUE_URL, log);

const engine = createEngine({ db, queue, registry, secrets, fetch: createSafeFetch(), log });
const worker = startBullWorker(engine, env.QUEUE_URL, { concurrency: CONCURRENCY, log });

const sweeper = engine.startSweeper(SWEEP_EVERY_MS);
log.info({ concurrency: CONCURRENCY }, 'worker started');

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await Promise.allSettled([sweeper.stop(), worker.close()]); // waits for work in progress
  await Promise.allSettled([queue.close(), closeDb()]);
  process.exit(0);
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
