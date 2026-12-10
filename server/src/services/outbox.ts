export interface OutboxMessage {
  channel: 'email' | 'sms';
  to: string;
  subject?: string;
  text: string;
  code?: string;
  at: Date;
}

/** Keeps the most recent console-provider messages in memory (used by tests and local development). */
export class Outbox {
  readonly messages: OutboxMessage[] = [];

  push(message: OutboxMessage): void {
    this.messages.push(message);
    if (this.messages.length > 200) this.messages.shift();
  }

  lastCodeFor(to: string): string | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m && m.to === to && m.code) return m.code;
    }
    return undefined;
  }

  clear(): void {
    this.messages.length = 0;
  }
}
