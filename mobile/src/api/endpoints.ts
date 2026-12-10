import { api, publicRequest } from './client';
import type {
  AuthResult,
  Ban,
  DeviceInfo,
  Group,
  GroupDetail,
  LocationPoint,
  LocationUpdateResult,
  Member,
  PublicConfig,
  Session,
  User,
} from './types';

export interface GroupSettingsPatch {
  name?: string;
  requireApproval?: boolean;
  locked?: boolean;
  maxMembers?: number;
  expiresInHours?: number | null;
}

export const authApi = {
  config: () => publicRequest<PublicConfig>('/v1/config', { timeoutMs: 8_000 }),
  signUp: (body: { email: string; password: string; displayName: string; device?: DeviceInfo }) =>
    publicRequest<AuthResult>('/v1/auth/email/sign-up', { method: 'POST', body }),
  signIn: (body: { email: string; password: string; device?: DeviceInfo }) =>
    publicRequest<AuthResult>('/v1/auth/email/sign-in', { method: 'POST', body }),
  verifyEmail: (code: string) => api<{ user: User }>('/v1/auth/email/verify', { method: 'POST', body: { code } }),
  resendEmail: () => api<{ resendAfterSeconds: number }>('/v1/auth/email/resend', { method: 'POST' }),
  forgotPassword: (email: string) => publicRequest<void>('/v1/auth/password/forgot', { method: 'POST', body: { email } }),
  resetPassword: (body: { email: string; code: string; newPassword: string; device?: DeviceInfo }) =>
    publicRequest<AuthResult>('/v1/auth/password/reset', { method: 'POST', body }),
  startPhone: (body: { phone: string; country?: string }) =>
    publicRequest<{ phone: string; resendAfterSeconds: number; expiresInSeconds: number }>('/v1/auth/phone/start', {
      method: 'POST',
      body,
    }),
  verifyPhone: (body: { phone: string; code: string; country?: string; device?: DeviceInfo }) =>
    publicRequest<AuthResult>('/v1/auth/phone/verify', { method: 'POST', body }),
  google: (body: { idToken: string; device?: DeviceInfo }) =>
    publicRequest<AuthResult>('/v1/auth/google', { method: 'POST', body }),
  signOut: (refreshToken: string) =>
    publicRequest<void>('/v1/auth/sign-out', { method: 'POST', body: { refreshToken }, timeoutMs: 5_000 }),
  signOutAll: () => api<void>('/v1/auth/sign-out-all', { method: 'POST' }),
};

export const meApi = {
  get: () => api<{ user: User }>('/v1/me'),
  update: (body: { displayName: string }) => api<{ user: User }>('/v1/me', { method: 'PATCH', body }),
  changePassword: (body: { currentPassword?: string; newPassword: string }) =>
    api<void>('/v1/me/password', { method: 'POST', body }),
  sessions: () => api<{ sessions: Session[] }>('/v1/me/sessions'),
  revokeSession: (id: string) => api<void>(`/v1/me/sessions/${id}`, { method: 'DELETE' }),
  deleteAccount: () => api<void>('/v1/me', { method: 'DELETE', body: { confirm: 'DELETE' } }),
};

export const groupsApi = {
  list: () => api<{ groups: Group[] }>('/v1/groups'),
  create: (body: { name: string; requireApproval?: boolean; expiresInHours?: number | null }) =>
    api<GroupDetail>('/v1/groups', { method: 'POST', body }),
  join: (code: string) =>
    api<{ group: Group; status: 'active' | 'pending'; alreadyMember: boolean }>('/v1/groups/join', {
      method: 'POST',
      body: { code },
    }),
  get: (id: string) => api<GroupDetail>(`/v1/groups/${id}`),
  update: (id: string, body: GroupSettingsPatch) => api<{ group: Group }>(`/v1/groups/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => api<void>(`/v1/groups/${id}`, { method: 'DELETE' }),
  rotateCode: (id: string) => api<{ group: Group }>(`/v1/groups/${id}/code`, { method: 'POST' }),
  leave: (id: string) => api<{ sharingGroups: number }>(`/v1/groups/${id}/leave`, { method: 'POST' }),
  setMySharing: (id: string, sharingEnabled: boolean) =>
    api<{ member: Member; sharingGroups: number }>(`/v1/groups/${id}/me`, { method: 'PATCH', body: { sharingEnabled } }),
  approve: (id: string, userId: string) =>
    api<{ member: Member }>(`/v1/groups/${id}/members/${userId}/approve`, { method: 'POST' }),
  setRole: (id: string, userId: string, role: 'admin' | 'member') =>
    api<{ member: Member }>(`/v1/groups/${id}/members/${userId}`, { method: 'PATCH', body: { role } }),
  removeMember: (id: string, userId: string, ban = false) =>
    api<void>(`/v1/groups/${id}/members/${userId}${ban ? '?ban=true' : ''}`, { method: 'DELETE' }),
  transfer: (id: string, userId: string) =>
    api<{ group: Group }>(`/v1/groups/${id}/transfer`, { method: 'POST', body: { userId } }),
  bans: (id: string) => api<{ bans: Ban[] }>(`/v1/groups/${id}/bans`),
  unban: (id: string, userId: string) => api<void>(`/v1/groups/${id}/bans/${userId}`, { method: 'DELETE' }),
};

export const locationsApi = {
  update: (body: { points: LocationPoint[]; battery: number | null }) =>
    api<LocationUpdateResult>('/v1/locations', { method: 'POST', body, timeoutMs: 20_000 }),
  clear: () => api<void>('/v1/locations', { method: 'DELETE' }),
};
