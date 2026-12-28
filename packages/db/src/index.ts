import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

export * as schema from './schema';

export function createDb(connectionString: string, options: Omit<pg.PoolConfig, 'connectionString'> = {}) {
  const pool = new pg.Pool({ max: 10, ...options, connectionString });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (err) => console.error('[db] idle connection error:', err.message));
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

export type Db = ReturnType<typeof createDb>['db'];
