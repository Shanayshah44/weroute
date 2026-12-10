/**
 * Realtime fan-out used by the services. The Socket.IO implementation lives in ./socket.ts;
 * the no-op version keeps services usable without a socket server (e.g. migrations, some tests).
 */
export interface RealtimeBus {
  toGroup(groupId: string, event: string, payload: unknown): void;
  toUser(userId: string, event: string, payload: unknown): void;
  removeUserFromGroup(userId: string, groupId: string): void;
  closeGroup(groupId: string): void;
  disconnectSession(sessionId: string): void;
  disconnectUser(userId: string): void;
}

export const noopRealtime: RealtimeBus = {
  toGroup() {},
  toUser() {},
  removeUserFromGroup() {},
  closeGroup() {},
  disconnectSession() {},
  disconnectUser() {},
};

/** Events emitted to clients. Keep in sync with mobile/src/realtime/events.ts. */
export const ServerEvents = {
  location: 'location',
  locationRemoved: 'location:removed',
  memberJoined: 'member:joined',
  memberUpdated: 'member:updated',
  memberLeft: 'member:left',
  memberRemoved: 'member:removed',
  memberPending: 'member:pending',
  groupUpdated: 'group:updated',
  groupDeleted: 'group:deleted',
  groupRemoved: 'group:removed',
  groupApproved: 'group:approved',
} as const;
