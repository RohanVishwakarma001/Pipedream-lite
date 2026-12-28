import IORedis from 'ioredis';
import './env';
import { log } from './log';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

function watch(client: IORedis, name: string) {
  let down = false;
  client.on('error', (err) => {
    // ioredis retries for ever, so only the first failure is worth a line.
    if (!down) log.error({ err, client: name }, 'redis unreachable; retrying');
    down = true;
  });
  client.on('ready', () => {
    log.info({ client: name }, 'redis connected');
    down = false;
  });
  return client;
}

/** For the queue worker and live updates, which should wait out an outage. */
export const redis = watch(new IORedis(REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false }), 'worker');

/** For anything a web request waits on: errors at once when Redis is down instead of hanging. */
export const failFastRedis = watch(
  new IORedis(REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 2_000 }),
  'requests'
);
