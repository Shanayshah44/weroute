import { loadConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { createPgliteDatabase, createPostgresDatabase } from './index.js';
import { migrate } from './migrate.js';

// Standalone migration runner: `npm run migrate` (after `npm run build`).
const config = loadConfig();
const log = createLogger({ level: config.LOG_LEVEL, pretty: false });
const db = config.DATABASE_URL
  ? await createPostgresDatabase(config.DATABASE_URL, { ssl: config.DATABASE_SSL })
  : await createPgliteDatabase(config.PGLITE_DATA_DIR);

try {
  const applied = await migrate(db, log);
  log.info(`Migrations complete (${applied} applied)`);
} finally {
  await db.close();
}
