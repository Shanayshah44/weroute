import type { AppContext } from '../context.js';

export interface CleanupResult {
  locations: number;
  codes: number;
  sessions: number;
  groups: number;
}

/** Enforces data retention: old positions, used/expired codes, dead sessions and ended groups. */
export async function runCleanup(ctx: AppContext): Promise<CleanupResult> {
  const cutoff = new Date(Date.now() - ctx.config.LOCATION_RETENTION_HOURS * 3_600_000);
  const locations = await ctx.db.query('DELETE FROM user_locations WHERE received_at < $1', [cutoff]);
  const codes = await ctx.db.query(`DELETE FROM verification_codes WHERE created_at < now() - interval '1 day'`);
  const sessions = await ctx.db.query(
    `DELETE FROM sessions WHERE expires_at < now() OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days')`,
  );
  // Expired groups stay readable ("trip ended") for a day, then disappear.
  const groups = await ctx.db.query<{ id: string }>(
    `DELETE FROM groups WHERE expires_at IS NOT NULL AND expires_at < now() - interval '1 day' RETURNING id`,
  );
  for (const g of groups.rows) ctx.realtime.closeGroup(g.id);
  return { locations: locations.rowCount, codes: codes.rowCount, sessions: sessions.rowCount, groups: groups.rowCount };
}

export function startCleanupJob(ctx: AppContext, intervalMs = 10 * 60_000): () => void {
  const run = () => {
    runCleanup(ctx)
      .then((r) => {
        if (r.locations || r.groups || r.sessions) ctx.log.info(r, 'Cleanup completed');
      })
      .catch((err: unknown) => ctx.log.error({ err }, 'Cleanup failed'));
  };
  const first = setTimeout(run, 5_000);
  const timer = setInterval(run, intervalMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
