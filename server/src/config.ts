import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const csv = z.string().transform((s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean),
);

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().default('0.0.0.0'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    DATABASE_URL: optionalString,
    DATABASE_SSL: bool.default(false),
    PGLITE_DATA_DIR: z.string().default('./.data/pglite'),

    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_ISSUER: z.string().default('weroute'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(60),

    TRUST_PROXY: z.string().default('false'),
    CORS_ORIGINS: csv.default([]),
    RATE_LIMIT_ENABLED: bool.default(true),

    EMAIL_PROVIDER: z.enum(['console', 'smtp']).default('console'),
    SMTP_URL: optionalString,
    EMAIL_FROM: z.string().default('WeRoute <no-reply@weroute.app>'),

    SMS_PROVIDER: z.enum(['console', 'twilio', 'disabled']).default('console'),
    TWILIO_ACCOUNT_SID: optionalString,
    TWILIO_AUTH_TOKEN: optionalString,
    TWILIO_VERIFY_SERVICE_SID: optionalString,
    PHONE_DEFAULT_COUNTRY: z
      .string()
      .regex(/^[A-Z]{2}$/, 'PHONE_DEFAULT_COUNTRY must be an ISO 3166-1 alpha-2 code like US or IN')
      .optional(),

    GOOGLE_CLIENT_IDS: csv.default([]),

    ALLOW_CONSOLE_PROVIDERS: bool.default(false),

    LOCATION_RETENTION_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    MAX_GROUPS_PER_USER: z.coerce.number().int().min(1).max(500).default(20),
    MAX_MEMBERS_PER_GROUP: z.coerce.number().int().min(2).max(500).default(50),

    REDIS_URL: optionalString,
    PUBLIC_WEB_URL: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_PROVIDER === 'smtp' && !env.SMTP_URL) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'SMTP_URL is required when EMAIL_PROVIDER=smtp' });
    }
    if (
      env.SMS_PROVIDER === 'twilio' &&
      !(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_VERIFY_SERVICE_SID)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_VERIFY_SERVICE_SID are required when SMS_PROVIDER=twilio',
      });
    }
    if (env.NODE_ENV === 'production') {
      if (!env.DATABASE_URL) {
        ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'DATABASE_URL (PostgreSQL) is required in production' });
      }
      if (/change[-_ ]?me/i.test(env.JWT_SECRET)) {
        ctx.addIssue({ code: 'custom', path: ['JWT_SECRET'], message: 'Set a real random JWT_SECRET in production' });
      }
      const usesConsole = env.EMAIL_PROVIDER === 'console' || env.SMS_PROVIDER === 'console';
      if (usesConsole && !env.ALLOW_CONSOLE_PROVIDERS) {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_PROVIDER'],
          message:
            'Console email/SMS providers only print codes to the server log. Configure SMTP/Twilio (or set SMS_PROVIDER=disabled), or set ALLOW_CONSOLE_PROVIDERS=true for a demo deployment.',
        });
      }
    }
  });

export type Env = z.output<typeof EnvSchema>;

export interface Config extends Env {
  trustProxy: boolean | number | string;
  isProduction: boolean;
  isTest: boolean;
}

export class ConfigError extends Error {}

function parseTrustProxy(value: string): boolean | number | string {
  const v = value.trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false' || v === '') return false;
  if (/^\d+$/.test(v)) return Number(v);
  return value;
}

export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  // Treat `KEY=` (empty) the same as an unset variable so defaults apply.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`);
    throw new ConfigError(`Invalid server configuration:\n${lines.join('\n')}`);
  }
  const env = parsed.data;
  return {
    ...env,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
  };
}
