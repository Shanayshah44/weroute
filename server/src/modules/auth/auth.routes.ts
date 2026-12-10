import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { getAuth, requireAuth } from '../../middleware/auth.js';
import { limiter } from '../../middleware/rateLimit.js';
import {
  deviceSchema,
  displayNameSchema,
  emailSchema,
  otpCodeSchema,
  parse,
  passwordSchema,
} from '../../lib/validation.js';

const countrySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/)
  .optional()
  .catch(undefined);

const signUpSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  device: deviceSchema,
});

const signInSchema = z.object({
  email: emailSchema,
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(128),
  device: deviceSchema,
});

const verifyEmailSchema = z.object({ code: otpCodeSchema });
const forgotSchema = z.object({ email: emailSchema });
const resetSchema = z.object({ email: emailSchema, code: otpCodeSchema, newPassword: passwordSchema, device: deviceSchema });
const phoneStartSchema = z.object({ phone: z.string().trim().min(4).max(32), country: countrySchema });
const phoneVerifySchema = z.object({
  phone: z.string().trim().min(4).max(32),
  code: otpCodeSchema,
  country: countrySchema,
  displayName: displayNameSchema.optional(),
  device: deviceSchema,
});
const googleSchema = z.object({ idToken: z.string().min(10).max(5000), device: deviceSchema });
const refreshSchema = z.object({ refreshToken: z.string().min(10).max(300) });

export function authRouter(ctx: AppContext): Router {
  const r = Router();
  const authLimit = limiter(ctx, { windowMs: 15 * 60_000, limit: 30 });
  const codeLimit = limiter(ctx, { windowMs: 60 * 60_000, limit: 15 });
  const refreshLimit = limiter(ctx, { windowMs: 15 * 60_000, limit: 120 });

  r.post('/email/sign-up', authLimit, async (req, res) => {
    const body = parse(signUpSchema, req.body);
    res.status(201).json(await ctx.auth.signUpWithEmail(body, body.device, req.ip));
  });

  r.post('/email/sign-in', authLimit, async (req, res) => {
    const body = parse(signInSchema, req.body);
    res.json(await ctx.auth.signInWithEmail(body.email, body.password, body.device, req.ip));
  });

  r.post('/email/verify', requireAuth(ctx), authLimit, async (req, res) => {
    const body = parse(verifyEmailSchema, req.body);
    res.json({ user: await ctx.auth.verifyEmail(getAuth(res).userId, body.code) });
  });

  r.post('/email/resend', requireAuth(ctx), codeLimit, async (_req, res) => {
    await ctx.auth.resendEmailVerification(getAuth(res).userId);
    res.status(202).json({ resendAfterSeconds: 60 });
  });

  r.post('/password/forgot', codeLimit, async (req, res) => {
    const body = parse(forgotSchema, req.body);
    await ctx.auth.requestPasswordReset(body.email);
    res.status(202).json({ ok: true });
  });

  r.post('/password/reset', authLimit, async (req, res) => {
    const body = parse(resetSchema, req.body);
    res.json(await ctx.auth.resetPassword(body, body.device, req.ip));
  });

  r.post('/phone/start', codeLimit, async (req, res) => {
    const body = parse(phoneStartSchema, req.body);
    res.status(202).json(await ctx.auth.startPhoneSignIn(body.phone, body.country));
  });

  r.post('/phone/verify', authLimit, async (req, res) => {
    const body = parse(phoneVerifySchema, req.body);
    res.json(await ctx.auth.verifyPhoneSignIn(body, body.device, req.ip));
  });

  r.post('/google', authLimit, async (req, res) => {
    const body = parse(googleSchema, req.body);
    res.json(await ctx.auth.signInWithGoogle(body.idToken, body.device, req.ip));
  });

  r.post('/refresh', refreshLimit, async (req, res) => {
    const body = parse(refreshSchema, req.body);
    res.json({ tokens: await ctx.tokens.refresh(body.refreshToken, req.ip) });
  });

  // Uses the refresh token (not the access token) so signing out works even when the access token expired.
  r.post('/sign-out', async (req, res) => {
    const body = parse(refreshSchema, req.body);
    await ctx.tokens.revokeByRefreshToken(body.refreshToken);
    res.status(204).end();
  });

  r.post('/sign-out-all', requireAuth(ctx), async (_req, res) => {
    await ctx.auth.signOutEverywhere(getAuth(res).userId);
    res.status(204).end();
  });

  return r;
}
