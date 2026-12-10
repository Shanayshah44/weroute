import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { getAuth, requireAuth } from '../../middleware/auth.js';
import { limiter } from '../../middleware/rateLimit.js';
import { displayNameSchema, parse, passwordSchema, uuidSchema } from '../../lib/validation.js';

const profileSchema = z.object({ displayName: displayNameSchema });
const passwordChangeSchema = z.object({
  currentPassword: z.string().max(128).optional(),
  newPassword: passwordSchema,
});
const deleteSchema = z.object({
  confirm: z.literal('DELETE', { error: 'Type DELETE to confirm' }),
});

export function meRouter(ctx: AppContext): Router {
  const r = Router();
  r.use(requireAuth(ctx));
  const sensitiveLimit = limiter(ctx, { windowMs: 15 * 60_000, limit: 10, by: 'user' });

  r.get('/', async (_req, res) => {
    res.json({ user: await ctx.users.me(getAuth(res).userId) });
  });

  r.patch('/', async (req, res) => {
    const body = parse(profileSchema, req.body);
    res.json({ user: await ctx.users.updateProfile(getAuth(res).userId, body) });
  });

  r.post('/password', sensitiveLimit, async (req, res) => {
    const body = parse(passwordChangeSchema, req.body);
    const auth = getAuth(res);
    await ctx.users.changePassword(auth.userId, auth.sessionId, body);
    res.status(204).end();
  });

  r.get('/sessions', async (_req, res) => {
    const auth = getAuth(res);
    res.json({ sessions: await ctx.users.listSessions(auth.userId, auth.sessionId) });
  });

  r.delete('/sessions/:sessionId', async (req, res) => {
    const sessionId = parse(uuidSchema, req.params.sessionId);
    await ctx.users.revokeSession(getAuth(res).userId, sessionId);
    res.status(204).end();
  });

  r.delete('/', sensitiveLimit, async (req, res) => {
    parse(deleteSchema, req.body ?? {});
    await ctx.users.deleteAccount(getAuth(res).userId);
    res.status(204).end();
  });

  return r;
}
