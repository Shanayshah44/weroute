import { Router } from 'express';
import type { AppContext } from '../../context.js';
import { getAuth, requireAuth, requireVerified } from '../../middleware/auth.js';
import { limiter } from '../../middleware/rateLimit.js';
import { parse } from '../../lib/validation.js';
import { locationUpdateSchema } from './locations.service.js';

export function locationsRouter(ctx: AppContext): Router {
  const r = Router();
  r.use(requireAuth(ctx), requireVerified);
  // Apps send at most one update every few seconds; this leaves headroom for retries and multiple devices.
  const updateLimit = limiter(ctx, { windowMs: 60_000, limit: 40, by: 'user', message: 'Location updates are being sent too often.' });

  r.post('/', updateLimit, async (req, res) => {
    const body = parse(locationUpdateSchema, req.body);
    res.json(await ctx.locations.update(getAuth(res).userId, body));
  });

  r.delete('/', async (_req, res) => {
    await ctx.locations.clear(getAuth(res).userId);
    res.status(204).end();
  });

  return r;
}
