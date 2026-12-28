import { envFields, parseEnv } from '@app/config';
import { createSecretBox, parseKeyRing } from '@app/crypto';
import { createDb } from '@app/db';
import { createBullQueue } from '@app/engine';
import { registry } from '@app/integrations';
import { pino } from 'pino';
import { createHooksApp } from './app';

const env = parseEnv({
  DATABASE_URL: envFields.DATABASE_URL,
  QUEUE_URL: envFields.QUEUE_URL,
  ENCRYPTION_KEYS: envFields.ENCRYPTION_KEYS,
  ENCRYPTION_CURRENT_KEY: envFields.ENCRYPTION_CURRENT_KEY,
  PORT: envFields.PORT.default(4001),
});
const log = pino({ name: 'hooks' });
const secrets = createSecretBox(parseKeyRing(env.ENCRYPTION_KEYS, env.ENCRYPTION_CURRENT_KEY));
const { db, close: closeDb } = createDb(env.DATABASE_URL);
const queue = createBullQueue(env.QUEUE_URL, log);

const server = createHooksApp({ db, queue, registry, secrets, log })
  .listen(env.PORT, () => log.info({ port: env.PORT }, 'listening'));

const stop = () => {
  server.close(async () => {
    await Promise.allSettled([queue.close(), closeDb()]);
    process.exit(0);
  });
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
