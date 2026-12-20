import { Inject, Injectable } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { APP_CONFIG, AppConfig } from '../config/env';

/** smtp://user:password@host:587 (STARTTLS) or smtps://user:password@host:465. Production never sends over an unprotected connection. */
export function smtpOptions(value: string, production: boolean) {
  const u = new URL(value);
  const secure = u.protocol === 'smtps:';
  if (!secure && u.protocol !== 'smtp:') throw new Error('SMTP_URL must start with smtp:// or smtps://');
  return {
    host: u.hostname, port: Number(u.port) || (secure ? 465 : 587), secure, requireTLS: production && !secure,
    auth: u.username ? { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) } : undefined,
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10_000,
  };
}

/** Outgoing mail over SMTP. Off until SMTP_URL and MAIL_FROM are set. The address and contents are never logged. */
@Injectable()
export class MailService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get enabled(): boolean {
    return !!(this.config.mail.smtpUrl && this.config.mail.from);
  }

  async send(to: string, subject: string, text: string, attachments?: { filename: string; content: Buffer; contentType: string }[]): Promise<void> {
    if (!this.enabled) throw new Error('mail is not set up');
    const transport = createTransport(smtpOptions(this.config.mail.smtpUrl!, this.config.nodeEnv === 'production'));
    try {
      await transport.sendMail({ from: this.config.mail.from, to, subject, text, attachments });
    } finally {
      transport.close();
    }
  }
}
