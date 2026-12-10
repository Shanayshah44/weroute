import { z } from 'zod';
import { badRequest } from './errors.js';

// A short list of passwords that are far too common to allow.
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwerty123',
  'qwertyuiop', '11111111', '00000000', 'iloveyou', 'abc12345', 'abcd1234', 'letmein1', 'welcome1',
  'admin123', 'passw0rd', 'football', 'baseball', 'sunshine', 'princess', 'starwars', 'whatever',
  'trustno1', '87654321', 'asdfghjk', 'zaq12wsx', 'qwerty12', '1q2w3e4r', 'weroute1', 'weroute123',
]);

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export const emailSchema = z
  .string({ error: 'Email is required' })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Enter a valid email address' }).max(254, 'Email is too long'));

export const passwordSchema = z
  .string({ error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((p) => !COMMON_PASSWORDS.has(p.toLowerCase()), 'This password is too common. Choose another one.');

export const displayNameSchema = z
  .string({ error: 'Name is required' })
  .trim()
  .min(1, 'Name is required')
  .max(50, 'Name must be at most 50 characters')
  .refine((s) => !CONTROL_CHARS.test(s), 'Name contains invalid characters');

export const groupNameSchema = z
  .string({ error: 'Group name is required' })
  .trim()
  .min(1, 'Group name is required')
  .max(60, 'Group name must be at most 60 characters')
  .refine((s) => !CONTROL_CHARS.test(s), 'Group name contains invalid characters');

export const otpCodeSchema = z
  .string({ error: 'Code is required' })
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code');

export const deviceSchema = z
  .object({
    name: z.string().trim().max(100).optional(),
    platform: z.enum(['ios', 'android', 'web', 'other']).optional(),
  })
  .optional();

export const uuidSchema = z.uuid({ error: 'Invalid id' });

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw badRequest('validation_error', issues[0]?.message ?? 'Invalid request', { issues });
  }
  return result.data;
}
