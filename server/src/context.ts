import type { Config } from './config.js';
import type { Database } from './db/index.js';
import { FixedWindowLimiter } from './lib/limiter.js';
import type { Logger } from './logger.js';
import { AuthService } from './modules/auth/auth.service.js';
import { CodeService } from './modules/auth/codes.js';
import { TokenService } from './modules/auth/tokens.js';
import { GroupService } from './modules/groups/groups.service.js';
import { LocationService } from './modules/locations/locations.service.js';
import { UserService } from './modules/users/users.service.js';
import { noopRealtime, type RealtimeBus } from './realtime/bus.js';
import { GoogleVerifier } from './services/google.js';
import { ConsoleMailer, SmtpMailer, type Mailer } from './services/mailer.js';
import { Outbox } from './services/outbox.js';
import { ConsoleSmsProvider, TwilioVerifyProvider, type PhoneOtpProvider } from './services/sms.js';

export interface AppContext {
  config: Config;
  log: Logger;
  db: Database;
  outbox: Outbox;
  mailer: Mailer;
  /** null when phone sign-in is disabled. */
  sms: PhoneOtpProvider | null;
  google: GoogleVerifier;
  /** Replaced by the Socket.IO bus once the realtime server is attached. */
  realtime: RealtimeBus;
  limiters: {
    login: FixedWindowLimiter;
    join: FixedWindowLimiter;
  };
  tokens: TokenService;
  codes: CodeService;
  auth: AuthService;
  users: UserService;
  groups: GroupService;
  locations: LocationService;
}

export interface ContextDeps {
  config: Config;
  log: Logger;
  db: Database;
  outbox?: Outbox;
  mailer?: Mailer;
  sms?: PhoneOtpProvider | null;
  google?: GoogleVerifier;
}

function createSmsProvider(config: Config, log: Logger, outbox: Outbox): PhoneOtpProvider | null {
  switch (config.SMS_PROVIDER) {
    case 'twilio':
      return new TwilioVerifyProvider(config.TWILIO_ACCOUNT_SID!, config.TWILIO_AUTH_TOKEN!, config.TWILIO_VERIFY_SERVICE_SID!);
    case 'console':
      return new ConsoleSmsProvider(log, outbox);
    default:
      return null;
  }
}

export function createContext(deps: ContextDeps): AppContext {
  const { config, log, db } = deps;
  const outbox = deps.outbox ?? new Outbox();
  const limit = (n: number) => (config.RATE_LIMIT_ENABLED ? n : Number.MAX_SAFE_INTEGER);

  const ctx = {
    config,
    log,
    db,
    outbox,
    mailer:
      deps.mailer ??
      (config.EMAIL_PROVIDER === 'smtp' ? new SmtpMailer(config.SMTP_URL!, config.EMAIL_FROM) : new ConsoleMailer(log, outbox)),
    sms: deps.sms !== undefined ? deps.sms : createSmsProvider(config, log, outbox),
    google: deps.google ?? new GoogleVerifier(config.GOOGLE_CLIENT_IDS),
    realtime: noopRealtime,
    limiters: {
      login: new FixedWindowLimiter(limit(10), 15 * 60_000),
      join: new FixedWindowLimiter(limit(20), 15 * 60_000),
    },
  } as AppContext;

  ctx.tokens = new TokenService(ctx);
  ctx.codes = new CodeService(ctx);
  ctx.auth = new AuthService(ctx);
  ctx.users = new UserService(ctx);
  ctx.groups = new GroupService(ctx);
  ctx.locations = new LocationService(ctx);
  return ctx;
}
