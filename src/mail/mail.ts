import { Global, Injectable, Logger, Module, OnModuleInit } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import { env, webOrigins } from '../config/env';
import { JobsService } from '../jobs/jobs';

export interface Mail {
  to: string;
  subject: string;
  lines: string[];
  code?: string;
  link?: { label: string; path: string };
  replyTo?: string;
  ics?: string;
}

const esc = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Sends one email. Replaced by an in-memory version in tests. */
@Injectable()
export class MailTransport {
  private readonly log = new Logger('Mail');
  private smtp?: Transporter;

  async send(m: Mail): Promise<void> {
    const e = env();
    if (!e.MAIL_HOST || !e.MAIL_FROM_ADDRESS) {
      // Only possible in development: startup requires these settings elsewhere.
      this.log.warn(`Email is not configured. Not sent: "${m.subject}"${m.code ? ` (code ${m.code})` : ''}`);
      return;
    }
    this.smtp ??= createTransport({
      host: e.MAIL_HOST,
      port: e.MAIL_PORT,
      secure: e.MAIL_PORT === 465,
      requireTLS: e.MAIL_PORT !== 465 && !['localhost', '127.0.0.1'].includes(e.MAIL_HOST),
      auth: e.MAIL_USERNAME ? { user: e.MAIL_USERNAME, pass: e.MAIL_PASSWORD } : undefined,
    });
    const url = m.link && `${webOrigins()[0]}${m.link.path}`;
    const text = [...m.lines, m.code, url && `${m.link!.label}: ${url}`, 'ClinicsRx is not for emergencies. If you have a medical emergency, call 911.']
      .filter(Boolean)
      .join('\n\n');
    const html = `<!doctype html><html lang="en"><body style="margin:0;background:#f4f6f5;font-family:Arial,sans-serif;color:#22302d"><div style="max-width:560px;margin:0 auto;padding:32px 24px;background:#fff"><p style="font-size:20px;font-weight:bold;color:#1d5c53">ClinicsRx</p>${m.lines
      .map((l) => `<p style="line-height:1.6;white-space:pre-line">${esc(l)}</p>`)
      .join('')}${m.code ? `<p style="font-size:30px;font-weight:bold;letter-spacing:6px">${esc(m.code)}</p>` : ''}${
      url ? `<p><a href="${esc(url)}" style="color:#1d5c53">${esc(m.link!.label)}</a></p>` : ''
    }<p style="font-size:12px;color:#66736f">ClinicsRx is not for emergencies. If you have a medical emergency, call 911.</p></div></body></html>`;
    await this.smtp.sendMail({
      from: { name: e.MAIL_FROM_NAME, address: e.MAIL_FROM_ADDRESS },
      to: m.to,
      replyTo: m.replyTo,
      subject: m.subject,
      text,
      html,
      icalEvent: m.ics ? { method: 'REQUEST', filename: 'invite.ics', content: m.ics } : undefined,
    });
  }
}

/** Queues emails. Never put health details in an email: say "sign in to view". */
@Injectable()
export class MailService implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly transport: MailTransport,
  ) {}

  onModuleInit() {
    this.jobs.handle<{ mail: Mail }>('mail.send', ({ mail }) => this.transport.send(mail));
  }
  queue(mail: Mail) {
    return this.jobs.tryAdd('mail.send', { mail });
  }
  /** Sends at once, so a sign-in code is never stored in the queue. */
  sendNow(mail: Mail) {
    return this.transport.send(mail);
  }
}

@Global()
@Module({ providers: [MailService, MailTransport], exports: [MailService] })
export class MailModule {}
