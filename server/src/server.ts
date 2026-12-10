import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import type { IoServer } from './realtime/socket.js';
import { createApp } from './app.js';
import type { AppContext } from './context.js';
import { attachRealtime } from './realtime/socket.js';

export interface RunningServer {
  app: Express;
  httpServer: HttpServer;
  io: IoServer;
  url: string;
  close(): Promise<void>;
}

export async function startServer(ctx: AppContext, options: { port: number; host: string }): Promise<RunningServer> {
  const app = createApp(ctx);
  const httpServer = createServer(app);
  // Keep-alive slightly above typical load-balancer idle timeouts (60s) to avoid 502s.
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  const io = await attachRealtime(httpServer, ctx);

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(options.port, options.host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const { port } = httpServer.address() as AddressInfo;
  const host = options.host === '0.0.0.0' || options.host === '::' ? '127.0.0.1' : options.host;
  return {
    app,
    httpServer,
    io,
    url: `http://${host}:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        // Closes all sockets and the underlying HTTP server.
        void io.close(() => resolve());
      }),
  };
}
