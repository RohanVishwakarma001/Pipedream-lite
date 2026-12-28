import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import EmbeddedPostgres from 'embedded-postgres';
import { createDb } from '../src/index';

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => resolve(port));
  });
});

/** Starts a throwaway, real Postgres server with migrations applied. No Docker needed. */
export async function startTestDb(options: { max?: number } = {}) {
  const port = await freePort();
  const dir = await mkdtemp(join(tmpdir(), 'app-pg-'));
  const server = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'),
    user: 'postgres', password: 'postgres', port,
    persistent: true, // stop() below deletes the files, because Windows can hold them for a moment after exit
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {}, onError: () => {},
  });
  await server.initialise();
  await server.start();
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`;
  const { db, close } = createDb(url, { max: options.max ?? 20 });
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) });
  return {
    db,
    url,
    stop: async () => {
      await close();
      await server.stop();
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
