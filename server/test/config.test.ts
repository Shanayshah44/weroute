import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

const example = parseEnv(readFileSync(new URL('../.env.example', import.meta.url), 'utf8'));

describe('configuration', () => {
  it('accepts the documented .env.example for local development', () => {
    const config = loadConfig(example);
    expect(config).toMatchObject({ PORT: 4000, trustProxy: false, SMS_PROVIDER: 'console' });
    expect(config.DATABASE_URL).toBeUndefined();
    expect(config.PHONE_DEFAULT_COUNTRY).toBeUndefined();
  });

  it('refuses unsafe production settings with actionable messages', () => {
    expect(() => loadConfig({ ...example, NODE_ENV: 'production' })).toThrow(ConfigError);
    try {
      loadConfig({ ...example, NODE_ENV: 'production' });
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('JWT_SECRET');
      expect(message).toContain('Console email/SMS providers');
    }

    const ok = loadConfig({
      ...example,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      JWT_SECRET: 'a'.repeat(48),
      EMAIL_PROVIDER: 'smtp',
      SMTP_URL: 'smtps://user:pass@smtp.example.com:465',
      SMS_PROVIDER: 'disabled',
      TRUST_PROXY: '1',
    });
    expect(ok.trustProxy).toBe(1);
  });
});
