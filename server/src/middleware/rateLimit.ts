import type { Request, RequestHandler, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { AppContext } from '../context.js';
import type { AuthInfo } from './auth.js';

interface LimiterOptions {
  windowMs: number;
  limit: number;
  /** 'ip' (default) or 'user' (falls back to IP when unauthenticated). Must run after requireAuth for 'user'. */
  by?: 'ip' | 'user';
  message?: string;
}

export function limiter(ctx: AppContext, opts: LimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => !ctx.config.RATE_LIMIT_ENABLED,
    keyGenerator: (req: Request, res: Response) => {
      const auth = res.locals.auth as AuthInfo | undefined;
      if (opts.by === 'user' && auth) return `user:${auth.userId}`;
      return ipKeyGenerator(req.ip ?? 'unknown');
    },
    handler: (req: Request, res: Response) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const retryAfterSeconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(opts.windowMs / 1000);
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: {
          code: 'rate_limited',
          message: opts.message ?? 'Too many requests. Please wait a moment and try again.',
          details: { retryAfterSeconds },
        },
      });
    },
  });
}
