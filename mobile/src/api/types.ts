// Mirrors the server DTOs (server/src/modules/**). Keep in sync when the API changes.

export interface User {
  id: string;
  displayName: string | null;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  verified: boolean;
  createdAt: string;
}

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface AuthResult {
  user: User;
  tokens: TokenPair;
  isNewUser: boolean;
}

export type Role = 'owner' | 'admin' | 'member';
export type MemberStatus = 'active' | 'pending';

export interface Group {
  id: string;
  name: string;
  joinCode: string | null;
  requireApproval: boolean;
  locked: boolean;
  maxMembers: number;
  expiresAt: string | null;
  isExpired: boolean;
  memberCount: number;
  pendingCount: number;
  myRole: Role;
  myStatus: MemberStatus;
  mySharingEnabled: boolean;
  createdAt: string;
}

export interface MemberLocation {
  lat: number;
  lng: number;
  accuracy: number | null;
  altitude: number | null;
  heading: number | null;
  speed: number | null;
  battery: number | null;
  mocked: boolean;
  recordedAt: string;
  receivedAt: string;
}

export interface Member {
  userId: string;
  displayName: string | null;
  role: Role;
  status: MemberStatus;
  sharingEnabled: boolean;
  joinedAt: string;
  location: MemberLocation | null;
}

export interface GroupDetail {
  group: Group;
  members: Member[];
}

export interface Session {
  id: string;
  deviceName: string | null;
  platform: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

export interface Ban {
  userId: string;
  displayName: string | null;
  bannedAt: string;
}

export interface PublicConfig {
  auth: { email: boolean; phone: boolean; google: boolean };
  limits: { maxGroupsPerUser: number; maxMembersPerGroup: number; locationRetentionHours: number };
  webUrl: string | null;
}

export interface LocationPoint {
  lat: number;
  lng: number;
  accuracy: number | null;
  altitude: number | null;
  heading: number | null;
  speed: number | null;
  recordedAt: number;
  mocked: boolean;
}

export interface LocationUpdateResult {
  accepted: number;
  sharingGroups: number;
}

export interface DeviceInfo {
  name?: string;
  platform?: 'ios' | 'android' | 'web' | 'other';
}
