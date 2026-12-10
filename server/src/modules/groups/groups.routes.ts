import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { getAuth, requireAuth, requireVerified } from '../../middleware/auth.js';
import { limiter } from '../../middleware/rateLimit.js';
import { groupNameSchema, parse, uuidSchema } from '../../lib/validation.js';

const expiresInHoursSchema = z.number().int().min(1).max(720).nullable();

const createSchema = z.object({
  name: groupNameSchema,
  requireApproval: z.boolean().optional(),
  maxMembers: z.number().int().min(2).max(500).optional(),
  expiresInHours: expiresInHoursSchema.optional(),
});

const updateSchema = z
  .object({
    name: groupNameSchema.optional(),
    requireApproval: z.boolean().optional(),
    locked: z.boolean().optional(),
    maxMembers: z.number().int().min(2).max(500).optional(),
    expiresInHours: expiresInHoursSchema.optional(),
  })
  .strict();

const joinSchema = z.object({ code: z.string({ error: 'Enter a join code' }).trim().min(1, 'Enter a join code').max(32) });
const sharingSchema = z.object({ sharingEnabled: z.boolean() });
const roleSchema = z.object({ role: z.enum(['admin', 'member']) });
const transferSchema = z.object({ userId: uuidSchema });

export function groupsRouter(ctx: AppContext): Router {
  const r = Router();
  r.use(requireAuth(ctx), requireVerified);
  const joinLimit = limiter(ctx, { windowMs: 15 * 60_000, limit: 30, message: 'Too many join attempts. Try again later.' });
  const writeLimit = limiter(ctx, { windowMs: 60_000, limit: 60, by: 'user' });

  const groupId = (params: Record<string, unknown>) => parse(uuidSchema, params.groupId);
  const userId = (params: Record<string, unknown>) => parse(uuidSchema, params.userId);

  r.get('/', async (_req, res) => {
    res.json({ groups: await ctx.groups.list(getAuth(res).userId) });
  });

  r.post('/', writeLimit, async (req, res) => {
    const body = parse(createSchema, req.body);
    res.status(201).json(await ctx.groups.create(getAuth(res).userId, body));
  });

  r.post('/join', joinLimit, async (req, res) => {
    const body = parse(joinSchema, req.body);
    res.json(await ctx.groups.join(getAuth(res).userId, body.code));
  });

  r.get('/:groupId', async (req, res) => {
    res.json(await ctx.groups.getDetail(getAuth(res).userId, groupId(req.params)));
  });

  r.patch('/:groupId', writeLimit, async (req, res) => {
    const body = parse(updateSchema, req.body);
    res.json({ group: await ctx.groups.updateSettings(getAuth(res).userId, groupId(req.params), body) });
  });

  r.delete('/:groupId', writeLimit, async (req, res) => {
    await ctx.groups.deleteGroup(getAuth(res).userId, groupId(req.params));
    res.status(204).end();
  });

  r.post('/:groupId/code', writeLimit, async (req, res) => {
    res.json({ group: await ctx.groups.rotateCode(getAuth(res).userId, groupId(req.params)) });
  });

  r.post('/:groupId/leave', writeLimit, async (req, res) => {
    res.json(await ctx.groups.leave(getAuth(res).userId, groupId(req.params)));
  });

  r.patch('/:groupId/me', writeLimit, async (req, res) => {
    const body = parse(sharingSchema, req.body);
    res.json(await ctx.groups.setMySharing(getAuth(res).userId, groupId(req.params), body.sharingEnabled));
  });

  r.post('/:groupId/members/:userId/approve', writeLimit, async (req, res) => {
    res.json({ member: await ctx.groups.approve(getAuth(res).userId, groupId(req.params), userId(req.params)) });
  });

  r.patch('/:groupId/members/:userId', writeLimit, async (req, res) => {
    const body = parse(roleSchema, req.body);
    res.json({ member: await ctx.groups.setRole(getAuth(res).userId, groupId(req.params), userId(req.params), body.role) });
  });

  // DELETE /:groupId/members/:userId?ban=true removes (or rejects) a member; ban=true also blocks rejoining.
  r.delete('/:groupId/members/:userId', writeLimit, async (req, res) => {
    const ban = req.query.ban === 'true' || req.query.ban === '1';
    await ctx.groups.removeMember(getAuth(res).userId, groupId(req.params), userId(req.params), ban);
    res.status(204).end();
  });

  r.post('/:groupId/transfer', writeLimit, async (req, res) => {
    const body = parse(transferSchema, req.body);
    res.json({ group: await ctx.groups.transferOwnership(getAuth(res).userId, groupId(req.params), body.userId) });
  });

  r.get('/:groupId/bans', async (req, res) => {
    res.json({ bans: await ctx.groups.listBans(getAuth(res).userId, groupId(req.params)) });
  });

  r.delete('/:groupId/bans/:userId', writeLimit, async (req, res) => {
    await ctx.groups.unban(getAuth(res).userId, groupId(req.params), userId(req.params));
    res.status(204).end();
  });

  return r;
}
