import type { Server as HttpServer } from 'node:http';
import { Server, type DefaultEventsMap } from 'socket.io';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { AppError } from '../lib/errors.js';
import { FixedWindowLimiter } from '../lib/limiter.js';
import { parse, uuidSchema } from '../lib/validation.js';
import { locationUpdateSchema } from '../modules/locations/locations.service.js';
import type { RealtimeBus } from './bus.js';

interface SocketData {
  userId: string;
  sessionId: string;
}

export type IoServer = Server<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>;

type Ack = (response: unknown) => void;

const groupPayload = z.object({ groupId: uuidSchema });

class SocketIoBus implements RealtimeBus {
  private readonly io: IoServer;

  constructor(io: IoServer) {
    this.io = io;
  }

  toGroup(groupId: string, event: string, payload: unknown) {
    this.io.to(`group:${groupId}`).emit(event, payload);
  }
  toUser(userId: string, event: string, payload: unknown) {
    this.io.to(`user:${userId}`).emit(event, payload);
  }
  removeUserFromGroup(userId: string, groupId: string) {
    this.io.in(`user:${userId}`).socketsLeave(`group:${groupId}`);
  }
  closeGroup(groupId: string) {
    this.io.in(`group:${groupId}`).socketsLeave(`group:${groupId}`);
  }
  disconnectSession(sessionId: string) {
    this.io.in(`session:${sessionId}`).disconnectSockets(true);
  }
  disconnectUser(userId: string) {
    this.io.in(`user:${userId}`).disconnectSockets(true);
  }
}

function socketError(code: string, message: string): Error & { data: { code: string } } {
  return Object.assign(new Error(message), { data: { code } });
}

/**
 * Socket.IO protocol (client events use acknowledgements: `{ ok: true, ... } | { ok: false, error }`):
 *  - group:subscribe   { groupId }          -> { ok, group, members }  start receiving a group's live events
 *  - group:unsubscribe { groupId }          -> { ok }
 *  - location:update   { points, battery }  -> { ok, accepted, sharingGroups }  (same as POST /v1/locations)
 * Server-to-client events are listed in ./bus.ts (ServerEvents).
 */
export async function attachRealtime(httpServer: HttpServer, ctx: AppContext): Promise<IoServer> {
  const io: IoServer = new Server(httpServer, {
    serveClient: false,
    maxHttpBufferSize: 32 * 1024,
    pingInterval: 25_000,
    pingTimeout: 20_000,
    cors: { origin: ctx.config.CORS_ORIGINS.length > 0 ? ctx.config.CORS_ORIGINS : false },
  });

  if (ctx.config.REDIS_URL) {
    // Lets several server instances share rooms and broadcasts.
    const { createClient } = await import('redis');
    const { createAdapter } = await import('@socket.io/redis-adapter');
    const pub = createClient({ url: ctx.config.REDIS_URL });
    const sub = pub.duplicate();
    pub.on('error', (err) => ctx.log.error({ err }, 'Redis pub error'));
    sub.on('error', (err) => ctx.log.error({ err }, 'Redis sub error'));
    await Promise.all([pub.connect(), sub.connect()]);
    io.adapter(createAdapter(pub, sub));
    ctx.log.info('Socket.IO Redis adapter enabled');
  }

  io.use(async (socket, next) => {
    try {
      const token: unknown = socket.handshake.auth?.token;
      if (typeof token !== 'string' || token === '') return next(socketError('unauthorized', 'Authentication required'));
      const claims = await ctx.tokens.verifyAccessToken(token);
      const session = await ctx.tokens.getActiveSession(claims.sessionId, claims.userId);
      if (!session) return next(socketError('session_revoked', 'Your session has ended. Please sign in again.'));
      if (!session.verified) return next(socketError('verification_required', 'Verify your account first.'));
      socket.data.userId = claims.userId;
      socket.data.sessionId = claims.sessionId;
      next();
    } catch (err) {
      next(err instanceof AppError ? socketError(err.code, err.message) : socketError('unauthorized', 'Authentication failed'));
    }
  });

  io.on('connection', (socket) => {
    const { userId, sessionId } = socket.data;
    void socket.join([`user:${userId}`, `session:${sessionId}`]);
    const limiter = new FixedWindowLimiter(ctx.config.RATE_LIMIT_ENABLED ? 40 : Number.MAX_SAFE_INTEGER, 10_000);

    const handle =
      (fn: (payload: unknown) => Promise<object>) =>
      async (payload: unknown, ack?: unknown): Promise<void> => {
        const reply: Ack = typeof ack === 'function' ? (ack as Ack) : () => undefined;
        if (limiter.consume('events') > 0) {
          reply({ ok: false, error: { code: 'rate_limited', message: 'Too many requests. Slow down.' } });
          return;
        }
        try {
          reply({ ok: true, ...(await fn(payload)) });
        } catch (err) {
          if (err instanceof AppError) {
            reply({ ok: false, error: { code: err.code, message: err.message } });
          } else {
            ctx.log.error({ err }, 'Socket handler failed');
            reply({ ok: false, error: { code: 'internal_error', message: 'Something went wrong.' } });
          }
        }
      };

    socket.on(
      'group:subscribe',
      handle(async (payload) => {
        const { groupId } = parse(groupPayload, payload);
        const detail = await ctx.groups.getDetail(userId, groupId);
        await socket.join(`group:${groupId}`);
        // Membership may have been revoked between the check and the join.
        if (!(await ctx.groups.isActiveMember(groupId, userId))) {
          await socket.leave(`group:${groupId}`);
          throw new AppError(404, 'group_not_found', 'Group not found, or you are no longer a member.');
        }
        return detail;
      }),
    );

    socket.on(
      'group:unsubscribe',
      handle(async (payload) => {
        const { groupId } = parse(groupPayload, payload);
        await socket.leave(`group:${groupId}`);
        return {};
      }),
    );

    socket.on(
      'location:update',
      handle((payload) => ctx.locations.update(userId, parse(locationUpdateSchema, payload))),
    );
  });

  ctx.realtime = new SocketIoBus(io);
  return io;
}
