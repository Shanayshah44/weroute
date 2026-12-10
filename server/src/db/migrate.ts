import type { Database } from './index.js';
import { migrations as allMigrations, type Migration } from './migrations.js';

const MIGRATION_LOCK_ID = 727_001;

/** Applies pending migrations inside one transaction guarded by an advisory lock (safe for multiple instances). */
export async function migrate(
  db: Database,
  log?: { info: (msg: string) => void },
  migrations: Migration[] = allMigrations,
): Promise<number> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version integer PRIMARY KEY,
      name text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  return db.transaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_ID})`);
    const { rows } = await tx.query<{ version: number }>('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.version));
    let count = 0;
    for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
      if (applied.has(m.version)) continue;
      await tx.exec(m.sql);
      await tx.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [m.version, m.name]);
      log?.info(`Applied migration ${m.version}_${m.name}`);
      count++;
    }
    return count;
  });
}
