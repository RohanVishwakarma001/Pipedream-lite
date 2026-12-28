import { fileURLToPath } from 'node:url';
import { envFields, parseEnv } from '@app/config';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './index';

const { DATABASE_URL } = parseEnv({ DATABASE_URL: envFields.DATABASE_URL });
const { db, close } = createDb(DATABASE_URL, { max: 1 });
try {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) });
  console.log('Migrations applied');
} finally {
  await close();
}
