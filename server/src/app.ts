import express, { type Express } from 'express';
import helmet from 'helmet';
import type { AppContext } from './context.js';
import { notFound } from './lib/errors.js';
import { errorHandler, requestLogger } from './middleware/errors.js';
import { limiter } from './middleware/rateLimit.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { groupsRouter } from './modules/groups/groups.routes.js';
import { locationsRouter } from './modules/locations/locations.routes.js';
import { meRouter } from './modules/users/me.routes.js';

export function publicConfig(ctx: AppContext) {
  return {
    auth: { email: true, phone: ctx.sms !== null, google: ctx.google.enabled },
    limits: {
      maxGroupsPerUser: ctx.config.MAX_GROUPS_PER_USER,
      maxMembersPerGroup: ctx.config.MAX_MEMBERS_PER_GROUP,
      locationRetentionHours: ctx.config.LOCATION_RETENTION_HOURS,
    },
    webUrl: ctx.config.PUBLIC_WEB_URL ?? null,
  };
}

export function createApp(ctx: AppContext): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', ctx.config.trustProxy);

  app.use(helmet());
  app.use(requestLogger(ctx.log));

  // Native apps don't need CORS; only listed web origins (e.g. an admin dashboard) are allowed.
  const origins = ctx.config.CORS_ORIGINS;
  if (origins.length > 0) {
    app.use((req, res, next) => {
      const origin = req.headers.origin;
      if (origin && origins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
      }
      next();
    });
  }

  app.use(express.json({ limit: '32kb' }));

  app.get('/', (_req, res) => {
    res.json({ name: 'WeRoute API', status: 'ok', docs: 'See README.md' });
  });
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/ready', async (_req, res) => {
    try {
      await ctx.db.query('SELECT 1');
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.use('/v1', limiter(ctx, { windowMs: 60_000, limit: 600 }));
  app.get('/v1/config', (_req, res) => {
    res.json(publicConfig(ctx));
  });
  app.use('/v1/auth', authRouter(ctx));
  app.use('/v1/me', meRouter(ctx));
  app.use('/v1/groups', groupsRouter(ctx));
  app.use('/v1/locations', locationsRouter(ctx));

  app.use(() => {
    throw notFound('route_not_found', 'Route not found');
  });
  app.use(errorHandler(ctx.log));
  return app;
}
