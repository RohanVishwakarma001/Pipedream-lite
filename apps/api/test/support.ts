import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
      .once('error', reject)
      .listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => resolve(port));
      });
  });

/**
 * Starts a throwaway Postgres with the Prisma schema applied, and points this process at it.
 * Call it before importing anything from src/, because .env may name a real database.
 */
export async function startTestDatabase() {
  const port = await freePort();
  const dir = await mkdtemp(join(tmpdir(), 'api-pg-'));
  const server = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'),
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: () => {},
  });
  await server.initialise();
  await server.start();

  process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`;
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  process.env.CLIENT_URL = 'http://localhost:3000';
  process.env.BETTER_AUTH_SECRET = 'test-secret-that-is-at-least-32-characters';
  process.env.SIGNUPS_ENABLED = 'true';
  // Set, but empty: otherwise a developer's own .env would be used, and tests could spend real money.
  process.env.ANTHROPIC_API_KEY = '';
  process.env.GITHUB_TOKEN = '';

  const prismaCli = require.resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'db', 'push', '--skip-generate'], {
    env: process.env,
    stdio: 'pipe',
  });

  return async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
}
