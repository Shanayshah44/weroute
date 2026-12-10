import type { Queryable } from '../../db/index.js';
import { notFound } from '../../lib/errors.js';

export interface UserRow {
  id: string;
  display_name: string | null;
  email: string | null;
  email_verified_at: Date | null;
  phone: string | null;
  phone_verified_at: Date | null;
  password_hash: string | null;
  password_changed_at: Date | null;
  google_sub: string | null;
  created_at: Date;
}

export interface UserDto {
  id: string;
  displayName: string | null;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  /** true once the user has proven ownership of at least one identity (email, phone or Google). */
  verified: boolean;
  createdAt: string;
}

export const USER_COLUMNS =
  'id, display_name, email, email_verified_at, phone, phone_verified_at, password_hash, password_changed_at, google_sub, created_at';

export function toUserDto(u: UserRow): UserDto {
  const emailVerified = u.email !== null && u.email_verified_at !== null;
  const phoneVerified = u.phone !== null && u.phone_verified_at !== null;
  return {
    id: u.id,
    displayName: u.display_name,
    email: u.email,
    emailVerified,
    phone: u.phone,
    phoneVerified,
    hasPassword: u.password_hash !== null,
    googleLinked: u.google_sub !== null,
    verified: emailVerified || phoneVerified || u.google_sub !== null,
    createdAt: u.created_at.toISOString(),
  };
}

export async function findUserById(q: Queryable, id: string, forUpdate = false): Promise<UserRow | null> {
  const { rows } = await q.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [id],
  );
  return rows[0] ?? null;
}

export async function getUserById(q: Queryable, id: string): Promise<UserRow> {
  const user = await findUserById(q, id);
  if (!user) throw notFound('user_not_found', 'Account not found');
  return user;
}

export async function findUserByEmail(q: Queryable, email: string, forUpdate = false): Promise<UserRow | null> {
  const { rows } = await q.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE email = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [email],
  );
  return rows[0] ?? null;
}
