import { Global, Injectable, Module } from '@nestjs/common';
import { AppSettings } from '@prisma/client';
import { MailService } from '../mail/mail';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit';
import { RedisService } from './redis';
import { SessionService } from './session';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  get(): Promise<AppSettings> {
    return this.prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  }
  update(data: Partial<Omit<AppSettings, 'id'>>) {
    return this.prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  }

  /** Emails staff. Carries reference numbers only, never patient or health details. */
  async notifyStaff(who: 'customerSupport' | 'operationsSupport' | 'escalationSupport', subject: string, lines: string[], path = '/admin/patients') {
    const s = await this.get();
    await this.mail.queue({ to: s[who] || s.customerSupport, subject, lines, link: { label: 'Open the admin console', path } });
  }
}

@Global()
@Module({
  providers: [SettingsService, AuditService, RedisService, SessionService],
  exports: [SettingsService, AuditService, RedisService, SessionService],
})
export class CommonModule {}
