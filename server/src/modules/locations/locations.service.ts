import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { Queryable } from '../../db/index.js';
import { ServerEvents } from '../../realtime/bus.js';
import { LOCATION_COLUMNS, toLocationDto, type LocationRow } from './location.dto.js';

export const locationPointSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).nullish(),
  altitude: z.number().min(-12_000).max(100_000).nullish(),
  heading: z.number().nullish(),
  speed: z.number().nullish(),
  /** Device timestamp in ms since epoch. */
  recordedAt: z.number().int().positive(),
  mocked: z.boolean().optional(),
});

export const locationUpdateSchema = z.object({
  points: z.array(locationPointSchema).min(1, 'At least one point is required').max(50),
  battery: z.number().min(0).max(100).nullish(),
});

export type LocationUpdate = z.output<typeof locationUpdateSchema>;

export interface LocationUpdateResult {
  accepted: number;
  /** Number of groups currently receiving this user's location. 0 means the app can stop tracking. */
  sharingGroups: number;
}

export class LocationService {
  private readonly ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async sharingGroupIds(userId: string, q: Queryable = this.ctx.db): Promise<string[]> {
    const { rows } = await q.query<{ group_id: string }>(
      `SELECT gm.group_id
         FROM group_members gm JOIN groups g ON g.id = gm.group_id
        WHERE gm.user_id = $1 AND gm.status = 'active' AND gm.sharing_enabled
          AND (g.expires_at IS NULL OR g.expires_at > now())`,
      [userId],
    );
    return rows.map((r) => r.group_id);
  }

  async countSharingGroups(userId: string): Promise<number> {
    return (await this.sharingGroupIds(userId)).length;
  }

  /** Stores the newest point (only the latest position is kept – no history) and fans it out to the user's groups. */
  async update(userId: string, input: LocationUpdate): Promise<LocationUpdateResult> {
    const now = Date.now();
    const oldest = now - this.ctx.config.LOCATION_RETENTION_HOURS * 3_600_000;

    let latest: (LocationUpdate['points'][number] & { recordedAt: number }) | null = null;
    for (const p of input.points) {
      // Devices with a clock running ahead would otherwise "win" forever; clamp to server time.
      const recordedAt = Math.min(p.recordedAt, now);
      if (recordedAt < oldest) continue;
      if (!latest || recordedAt > latest.recordedAt) latest = { ...p, recordedAt };
    }

    const groupIds = await this.sharingGroupIds(userId);
    if (groupIds.length === 0) {
      // Nobody can see this user, so don't keep their position at all.
      await this.ctx.db.query('DELETE FROM user_locations WHERE user_id = $1', [userId]);
      return { accepted: 0, sharingGroups: 0 };
    }
    if (!latest) return { accepted: 0, sharingGroups: groupIds.length };

    const heading = latest.heading != null && latest.heading >= 0 && latest.heading <= 360 ? latest.heading : null;
    const speed = latest.speed != null && latest.speed >= 0 && latest.speed <= 200 ? latest.speed : null;
    const battery = input.battery == null ? null : Math.round(input.battery);

    const { rows } = await this.ctx.db.query<LocationRow>(
      `INSERT INTO user_locations AS l
              (user_id, lat, lng, accuracy, altitude, heading, speed, battery, is_mocked, recorded_at, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       ON CONFLICT (user_id) DO UPDATE SET
              lat = EXCLUDED.lat, lng = EXCLUDED.lng, accuracy = EXCLUDED.accuracy, altitude = EXCLUDED.altitude,
              heading = EXCLUDED.heading, speed = EXCLUDED.speed, battery = COALESCE(EXCLUDED.battery, l.battery),
              is_mocked = EXCLUDED.is_mocked, recorded_at = EXCLUDED.recorded_at, received_at = now()
        WHERE l.recorded_at < EXCLUDED.recorded_at
       RETURNING ${LOCATION_COLUMNS}`,
      [
        userId,
        latest.lat,
        latest.lng,
        latest.accuracy ?? null,
        latest.altitude ?? null,
        heading,
        speed,
        battery,
        latest.mocked ?? false,
        new Date(latest.recordedAt),
      ],
    );

    const row = rows[0];
    if (row) {
      const location = toLocationDto(row);
      for (const groupId of groupIds) this.ctx.realtime.toGroup(groupId, ServerEvents.location, { groupId, userId, location });
    }
    return { accepted: row ? 1 : 0, sharingGroups: groupIds.length };
  }

  /** "Stop sharing": deletes the stored position and removes the marker from every group map. */
  async clear(userId: string): Promise<void> {
    await this.ctx.db.query('DELETE FROM user_locations WHERE user_id = $1', [userId]);
    const { rows } = await this.ctx.db.query<{ group_id: string }>(
      `SELECT group_id FROM group_members WHERE user_id = $1 AND status = 'active'`,
      [userId],
    );
    for (const { group_id } of rows) {
      this.ctx.realtime.toGroup(group_id, ServerEvents.locationRemoved, { groupId: group_id, userId });
    }
  }
}
