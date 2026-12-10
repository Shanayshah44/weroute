import { ConfigError, loadConfig } from './config.js';
import { createContext } from './context.js';
import { createPgliteDatabase, createPostgresDatabase, type Database } from './db/index.js';
import { migrate } from './db/migrate.js';
import { startCleanupJob } from './jobs/cleanup.js';
import { createLogger } from './logger.js';
import { startServer } from './server.js';

function canPrettyPrint(): boolean {
  try {
    import.meta.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      console.error('\nCopy server/.env.example to server/.env and fill in the values.');
      process.exit(1);
    }
    throw err;
  }

  const log = createLogger({
    level: config.LOG_LEVEL,
    pretty: config.NODE_ENV === 'development' && process.stdout.isTTY === true && canPrettyPrint(),
  });

  let db: Database;
  if (config.DATABASE_URL) {
    db = await createPostgresDatabase(config.DATABASE_URL, {
      ssl: config.DATABASE_SSL,
      onError: (err) => log.error({ err }, 'PostgreSQL pool error'),
    });
  } else {
    log.warn(`DATABASE_URL is not set – using embedded PGlite at ${config.PGLITE_DATA_DIR} (local development only)`);
    db = await createPgliteDatabase(config.PGLITE_DATA_DIR);
  }
  await migrate(db, log);

  const ctx = createContext({ config, log, db });
  log.info(
    {
      email: ctx.mailer.name,
      phone: ctx.sms?.name ?? 'disabled',
      google: ctx.google.enabled ? 'enabled' : 'disabled (set GOOGLE_CLIENT_IDS)',
    },
    'Auth providers',
  );

  const server = await startServer(ctx, { port: config.PORT, host: config.HOST });
  const stopCleanup = startCleanupJob(ctx);
  log.info(`WeRoute server listening on ${server.url} (bound to ${config.HOST}:${config.PORT})`);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received – shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    stopCleanup();
    await server.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error('Fatal error during startup:', err);
  process.exit(1);
});
