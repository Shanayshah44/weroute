import type { Logger } from '../logger.js';
import type { Outbox } from './outbox.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Only used by the console mailer so codes are easy to find in logs/tests. */
  code?: string;
}

export interface Mailer {
  readonly name: 'console' | 'smtp';
  send(message: EmailMessage): Promise<void>;
}

export class ConsoleMailer implements Mailer {
  readonly name = 'console' as const;
  private readonly log: Logger;
  private readonly outbox: Outbox;

  constructor(log: Logger, outbox: Outbox) {
    this.log = log;
    this.outbox = outbox;
  }

  async send(message: EmailMessage): Promise<void> {
    this.outbox.push({ channel: 'email', to: message.to, subject: message.subject, text: message.text, code: message.code, at: new Date() });
    this.log.warn(`[console-email] To: ${message.to} | ${message.subject}${message.code ? ` | CODE: ${message.code}` : ''}`);
  }
}

export class SmtpMailer implements Mailer {
  readonly name = 'smtp' as const;
  private readonly from: string;
  private transport: Promise<{ sendMail: (opts: Record<string, unknown>) => Promise<unknown> }>;

  constructor(smtpUrl: string, from: string) {
    this.from = from;
    this.transport = import('nodemailer').then((m) => m.default.createTransport(smtpUrl));
  }

  async send(message: EmailMessage): Promise<void> {
    const transport = await this.transport;
    await transport.sendMail({ from: this.from, to: message.to, subject: message.subject, text: message.text, html: message.html });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

export function codeEmail(kind: 'verify' | 'reset', code: string, name?: string | null): Omit<EmailMessage, 'to'> {
  const greeting = name ? `Hi ${name},` : 'Hi,';
  const action = kind === 'verify' ? 'verify your email address' : 'reset your password';
  const subject = kind === 'verify' ? `Your WeRoute verification code: ${code}` : `Your WeRoute password reset code: ${code}`;
  const text = `${greeting}\n\nUse this code to ${action}: ${code}\n\nThe code expires in 10 minutes. If you did not request it, you can ignore this email.\n\n— WeRoute`;
  const html = `<p>${escapeHtml(greeting)}</p><p>Use this code to ${action}:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>The code expires in 10 minutes. If you did not request it, you can ignore this email.</p><p>— WeRoute</p>`;
  return { subject, text, html, code };
}
