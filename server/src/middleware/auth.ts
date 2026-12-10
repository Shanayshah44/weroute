import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppContext } from '../context.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export interface AuthInfo {
  userId: string;
  sessionId: string;
  verified: boolean;
}

/** Verifies the Bearer access token and that its session is still active (revocation is immediate). */
export function requireAuth(ctx: AppContext): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) throw unauthorized();
    const claims = await ctx.tokens.verifyAccessToken(header.slice(7).trim());
    const session = await ctx.tokens.getActiveSession(claims.sessionId, claims.userId);
    if (!session) throw unauthorized('session_revoked', 'Your session has ended. Please sign in again.');
    const auth: AuthInfo = { ...claims, verified: session.verified };
    res.locals.auth = auth;
    next();
  };
}

/** Group and location features require a verified email, phone number or Google account. */
export const requireVerified: RequestHandler = (_req, res, next) => {
  if (!getAuth(res).verified) {
    throw forbidden('verification_required', 'Verify your email address before using groups.');
  }
  next();
};

export function getAuth(res: Response): AuthInfo {
  const auth = res.locals.auth as AuthInfo | undefined;
  if (!auth) throw unauthorized();
  return auth;
}
