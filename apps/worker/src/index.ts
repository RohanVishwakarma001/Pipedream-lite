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

// A plain timer rather than a queued job: the sweeper must survive the queue being emptied.
const sweep = () => engine.sweep().catch((err: unknown) => log.error({ err }, 'sweep failed'));
const sweeper = setInterval(sweep, SWEEP_EVERY_MS);
void sweep();
log.info({ concurrency: CONCURRENCY }, 'worker started');

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  clearInterval(sweeper);
  await worker.close(); // waits for steps in progress
  await Promise.allSettled([queue.close(), closeDb()]);
  process.exit(0);
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
