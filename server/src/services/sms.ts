import { AppError } from '../lib/errors.js';
import type { Logger } from '../logger.js';
import type { Outbox } from './outbox.js';

export interface PhoneOtpProvider {
  readonly name: 'console' | 'twilio';
  /** true when the provider generates and checks codes itself (Twilio Verify). */
  readonly managesCodes: boolean;
  send(phone: string, code: string | null): Promise<void>;
  check(phone: string, code: string): Promise<boolean>;
}

export class ConsoleSmsProvider implements PhoneOtpProvider {
  readonly name = 'console' as const;
  readonly managesCodes = false;
  private readonly log: Logger;
  private readonly outbox: Outbox;

  constructor(log: Logger, outbox: Outbox) {
    this.log = log;
    this.outbox = outbox;
  }

  async send(phone: string, code: string | null): Promise<void> {
    const text = `Your WeRoute code is ${code}`;
    this.outbox.push({ channel: 'sms', to: phone, text, code: code ?? undefined, at: new Date() });
    this.log.warn(`[console-sms] To: ${phone} | CODE: ${code}`);
  }

  async check(): Promise<boolean> {
    throw new Error('ConsoleSmsProvider does not check codes; codes are verified by the server');
  }
}

/** Twilio Verify (https://www.twilio.com/docs/verify/api) – Twilio generates, sends and checks the codes. */
export class TwilioVerifyProvider implements PhoneOtpProvider {
  readonly name = 'twilio' as const;
  readonly managesCodes = true;
  private readonly auth: string;
  private readonly baseUrl: string;

  constructor(accountSid: string, authToken: string, serviceSid: string) {
    this.auth = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
    this.baseUrl = `https://verify.twilio.com/v2/Services/${encodeURIComponent(serviceSid)}`;
  }

  private post(path: string, body: Record<string, string>) {
    return fetch(`${this.baseUrl}/${path}`, {
      method: 'POST',
      headers: { Authorization: this.auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
      signal: AbortSignal.timeout(10_000),
    });
  }

  async send(phone: string): Promise<void> {
    const res = await this.post('Verifications', { To: phone, Channel: 'sms' });
    if (!res.ok) {
      throw new AppError(502, 'sms_failed', 'We could not send the SMS code. Check the number or try again later.');
    }
  }

  async check(phone: string, code: string): Promise<boolean> {
    const res = await this.post('VerificationCheck', { To: phone, Code: code });
    // 404 = no pending verification (expired, already approved or too many attempts).
    if (res.status === 404) return false;
    if (!res.ok) throw new AppError(502, 'sms_failed', 'Could not verify the code right now. Try again.');
    const data = (await res.json()) as { status?: string };
    return data.status === 'approved';
  }
}
