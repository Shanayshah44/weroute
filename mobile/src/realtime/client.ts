import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSession } from '../api/client';
import type { GroupDetail } from '../api/types';
import { API_URL } from '../config';

// Server → client events (see server/src/realtime/bus.ts) plus two client-side ones.
export type RealtimeEvent =
  | 'location'
  | 'location:removed'
  | 'member:joined'
  | 'member:updated'
  | 'member:left'
  | 'member:removed'
  | 'member:pending'
  | 'group:updated'
  | 'group:deleted'
  | 'group:removed'
  | 'group:approved'
  /** Fresh group snapshot after (re)subscribing: { groupId, group, members } */
  | 'snapshot'
  /** Subscribing failed: { groupId, error: { code, message } } */
  | 'subscribe_error';

type Handler = (payload: any) => void;

interface Ack {
  ok: boolean;
  error?: { code: string; message: string };
}

class RealtimeClient {
  private socket: Socket | null = null;
  private readonly handlers = new Map<string, Set<Handler>>();
  private readonly connectionListeners = new Set<(connected: boolean) => void>();
  private readonly subscriptions = new Map<string, number>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelayMs = 1_000;
  connected = false;

  /** Connects (idempotent). Call when the app is in the foreground and the user is signed in. */
  start(): void {
    if (this.socket) {
      if (!this.socket.connected) this.socket.connect();
      return;
    }
    const socket = io(API_URL, {
      transports: ['websocket'],
      autoConnect: false,
      reconnection: true,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 15_000,
      timeout: 10_000,
      // Evaluated on every (re)connection attempt, so a refreshed token is always used.
      auth: (cb) => {
        getAccessToken()
          .then((token) => cb({ token: token ?? '' }))
          .catch(() => cb({ token: '' }));
      },
    });

    socket.on('connect', () => {
      this.retryDelayMs = 1_000;
      this.setConnected(true);
      for (const groupId of this.subscriptions.keys()) void this.sendSubscribe(groupId);
    });
    socket.on('disconnect', (reason) => {
      this.setConnected(false);
      // The server closed the connection (e.g. session revoked or token expired): don't auto-retry blindly.
      if (reason === 'io server disconnect') this.scheduleReconnect(true);
    });
    socket.on('connect_error', (err: Error & { data?: { code?: string } }) => {
      this.setConnected(false);
      const code = err.data?.code;
      if (!code) return; // transport error: socket.io keeps retrying by itself
      if (code === 'session_revoked' || code === 'verification_required') return; // handled by the auth flow
      // Middleware rejections are not retried automatically by socket.io.
      this.scheduleReconnect(code === 'token_expired' || code === 'invalid_token' || code === 'unauthorized');
    });
    socket.onAny((event: string, payload: unknown) => this.emitLocal(event, payload));

    this.socket = socket;
    socket.connect();
  }

  stop(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
    this.setConnected(false);
  }

  on(event: RealtimeEvent, handler: Handler): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(handler);
    return () => set.delete(handler);
  }

  onConnectionChange(listener: (connected: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  /** Receive a group's live events until the returned function is called. Snapshots arrive via 'snapshot'. */
  subscribe(groupId: string): () => void {
    this.subscriptions.set(groupId, (this.subscriptions.get(groupId) ?? 0) + 1);
    if (this.socket?.connected) void this.sendSubscribe(groupId);
    return () => {
      const count = (this.subscriptions.get(groupId) ?? 1) - 1;
      if (count > 0) {
        this.subscriptions.set(groupId, count);
        return;
      }
      this.subscriptions.delete(groupId);
      if (this.socket?.connected) this.socket.emit('group:unsubscribe', { groupId });
    };
  }

  private async sendSubscribe(groupId: string): Promise<void> {
    const socket = this.socket;
    if (!socket) return;
    try {
      const res = (await socket.timeout(10_000).emitWithAck('group:subscribe', { groupId })) as Ack & Partial<GroupDetail>;
      if (!this.subscriptions.has(groupId)) return;
      if (res.ok) this.emitLocal('snapshot', { groupId, group: res.group, members: res.members });
      else this.emitLocal('subscribe_error', { groupId, error: res.error });
    } catch {
      // Ack timed out; we'll resubscribe on the next connect.
    }
  }

  private scheduleReconnect(refreshFirst: boolean): void {
    if (this.retryTimer || !this.socket) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(this.retryDelayMs * 2, 30_000);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void (async () => {
        if (refreshFirst && (await refreshSession()) === 'expired') return;
        this.socket?.connect();
      })();
    }, delay);
  }

  private emitLocal(event: string, payload: unknown): void {
    this.handlers.get(event)?.forEach((handler) => handler(payload));
  }

  private setConnected(connected: boolean): void {
    if (this.connected === connected) return;
    this.connected = connected;
    this.connectionListeners.forEach((listener) => listener(connected));
  }
}

export const realtime = new RealtimeClient();
