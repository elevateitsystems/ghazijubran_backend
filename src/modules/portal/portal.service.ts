import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Actor, AuditService } from '../../common/audit';
import { encryptJson } from '../../common/crypto';
import { conflict, invalid, notFound } from '../../common/errors';
import { SessionService } from '../../common/session';
import { RedisService } from '../../common/redis';
import { SettingsService } from '../../common/settings';
import { isoDate } from '../../common/time';
import { email, mustBeTrue, optional, str } from '../../common/validation';
import { JobsService } from '../../jobs/jobs';
import { MailService } from '../../mail/mail';
import { isUniqueError, PrismaService } from '../../prisma/prisma.service';
import { LINK_SECONDS, StorageService } from '../../storage/storage';
import { OtpService } from '../auth/otp.service';
import { FilesService } from '../files/files';
import { addressFields, nameFields, weight } from '../intake/intake.schema';
import { caseId, genderLabel, orderNumber, orderStatus, phoneLabel } from './labels';

const readOnly = z.undefined({ message: 'Contact support to correct this.' }).optional();
export const profileSchema = z.object({
  ...nameFields,
  email,
  dateOfBirth: readOnly,
  state: readOnly,
  address: z.object({ ...addressFields, state: z.unknown().optional() }).transform(({ state: _, ...a }) => a),
});
export const preferencesSchema = z.object({ email: z.boolean(), sms: z.boolean(), reminders: z.boolean() });
export const pauseSchema = z.object({ months: z.union([z.literal(1), z.literal(2), z.literal(3)], { message: 'Choose 1, 2 or 3 months.' }) });
export const cancelSchema = z.object({ reason: str(1000, 'Tell us why, in at least 5 characters.', 5) });
export const refillSchema = z
  .object({
    prescriptionId: z.string().uuid(),
    weight,
    sideEffects: z.enum(['none', 'mild', 'significant'], { message: 'Choose an option.' }),
    sideEffectDetails: optional(str(2000)),
    adherence: z.enum(['all', 'most', 'few'], { message: 'Choose an option.' }),
    notes: optional(str(2000)),
    confirm: mustBeTrue('Please confirm your answers.'),
  })
  .superRefine((b, ctx) => {
    if (b.sideEffects !== 'none' && (b.sideEffectDetails ?? '').length < 10)
      ctx.addIssue({ code: 'custom', path: ['sideEffectDetails'], message: 'Describe the side effects in at least 10 characters.' });
  });

@Injectable()
export class PortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly storage: StorageService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
    private readonly jobs: JobsService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  // ── Profile ──

  async profile(patientId: string) {
    const p = await this.prisma.patientProfile.findUniqueOrThrow({ where: { id: patientId }, include: { user: true } });
    return {
      id: p.id, firstName: p.firstName, lastName: p.lastName, email: p.user.email, ...(p.pendingEmail && { pendingEmail: p.pendingEmail }),
      phone: phoneLabel(p.phone), dateOfBirth: isoDate(p.dateOfBirth), gender: genderLabel(p.gender),
      address: { line1: p.line1, line2: p.line2 ?? '', city: p.city, state: p.stateCode, zip: p.zip },
      optIns: { email: p.emailOptIn, sms: p.smsOptIn }, reminders: p.reminders,
    };
  }

  async updateProfile(patientId: string, userId: string, b: z.output<typeof profileSchema>) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const changing = b.email !== user.email;
    if (changing) {
      await this.redis.limit(`email-change:${userId}`, 5, 3600);
      if (await this.prisma.user.findUnique({ where: { email: b.email } })) throw conflict('EMAIL_IN_USE', 'That email address is already in use.');
    }
    await this.prisma.patientProfile.update({
      where: { id: patientId },
      data: { firstName: b.firstName, lastName: b.lastName, line1: b.address.line1, line2: b.address.line2 ?? null, city: b.address.city, zip: b.address.zip, pendingEmail: changing ? b.email : null },
    });
    // The new address only becomes the sign-in once its owner confirms a code.
    if (changing) await this.jobs.add('auth.email-change-code', { userId });
    await this.jobs.tryAdd('mdi.update-patient', { patientId });
    return this.profile(patientId);
  }

  async confirmEmail(patientId: string, userId: string, sessionId: string, code: string) {
    const p = await this.prisma.patientProfile.findUniqueOrThrow({ where: { id: patientId }, include: { user: true } });
    if (!p.pendingEmail) throw conflict('NO_PENDING_EMAIL', 'There is no email change to confirm.');
    await this.otp.consume(p.pendingEmail, code, 'email_change', userId);
    try {
      await this.prisma.$transaction([
        this.prisma.user.update({ where: { id: userId }, data: { email: p.pendingEmail } }),
        this.prisma.patientProfile.update({ where: { id: patientId }, data: { pendingEmail: null } }),
      ]);
    } catch (e) {
      if (isUniqueError(e)) throw conflict('EMAIL_IN_USE', 'That email address is already in use.');
      throw e;
    }
    await this.sessions.endOthers(userId, sessionId);
    await this.mail.queue({ to: p.user.email, subject: 'Your ClinicsRx email address was changed', lines: ['The email address of your account was changed. If this was not you, reply to this email right away.'], replyTo: (await this.settings.get()).customerSupport });
    await this.jobs.tryAdd('mdi.update-patient', { patientId });
    return this.profile(patientId);
  }

  async preferences(patientId: string, b: z.output<typeof preferencesSchema>) {
    const p = await this.prisma.patientProfile.findUniqueOrThrow({ where: { id: patientId } });
    if (b.sms && !p.phone) throw invalid({ sms: 'Add a phone number to get text messages.' });
    await this.prisma.patientProfile.update({ where: { id: patientId }, data: { emailOptIn: b.email, smsOptIn: b.sms, reminders: b.reminders } });
    await this.jobs.tryAdd('mdi.update-patient', { patientId });
    return b;
  }

  // ── Subscription ──

  private async plan(patientId: string) {
    const all = await this.prisma.subscription.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, include: { requests: { where: { status: 'requested' } } } });
    return all.find((s) => s.status === 'active' || s.status === 'paused') ?? all.find((s) => s.status === 'pending') ?? all[0];
  }
  async subscription(patientId: string) {
    const s = await this.plan(patientId);
    // A plan nobody has paid for yet is not shown as a subscription.
    if (!s || s.status === 'pending' || !s.renewsOn) return null;
    return { planName: s.planName, monthlyPrice: s.monthlyPriceCents / 100, renewsOn: isoDate(s.renewsOn), status: s.status };
  }

  async requestChange(patientId: string, type: 'pause' | 'cancel', months?: number, reason?: string) {
    const s = await this.plan(patientId);
    if (!s) throw notFound();
    if (type === 'pause' && s.status !== 'active') throw conflict('NOT_ACTIVE', 'Only an active plan can be paused.');
    if (s.status === 'cancelled') throw conflict('ALREADY_CANCELLED', 'This plan is already cancelled.');
    let r = s.requests.find((x) => x.type === type);
    if (!r) {
      try {
        r = await this.prisma.subscriptionRequest.create({ data: { subscriptionId: s.id, type, months, reason } });
      } catch (e) {
        if (!isUniqueError(e)) throw e; // sent twice at the same moment
        r = await this.prisma.subscriptionRequest.findFirstOrThrow({ where: { subscriptionId: s.id, type, status: 'requested' } });
      }
      await this.settings.notifyStaff(
        'customerSupport',
        `${type === 'pause' ? 'Pause' : 'Cancellation'} request #${r.number}`,
        [`A patient asked to ${type} their plan${months ? ` for ${months} month${months > 1 ? 's' : ''}` : ''}.`, 'Shipments already sent to the pharmacy cannot be stopped.'],
        `/admin/patients/${patientId}`,
      );
    }
    return { requestId: r.id, type: r.type, status: r.status };
  }

  // ── Care ──

  async activeCase(patientId: string) {
    const include = { history: { orderBy: { at: 'desc' as const } }, tasks: { where: { completedAt: null }, orderBy: { createdAt: 'asc' as const } } };
    const c =
      (await this.prisma.case.findFirst({ where: { patientId, status: { notIn: ['completed', 'cancelled'] } }, orderBy: { createdAt: 'desc' }, include })) ??
      (await this.prisma.case.findFirst({ where: { patientId }, orderBy: { createdAt: 'desc' }, include }));
    if (!c) return null;
    return {
      id: caseId(c.number), productName: c.productName, status: c.status, onHold: c.onHold, ...(c.holdReason && { holdReason: c.holdReason }),
      clinician: c.clinicianName ? { name: c.clinicianName, suffix: c.clinicianSuffix ?? '', online: false } : null,
      paymentMethodNeeded: c.mdiState === 'awaiting_payment_method',
      videoVisit: c.sync === 'live' && !['completed', 'cancelled'].includes(c.status),
      history: c.history.map((h) => ({ status: h.status, at: h.at, note: h.note })),
      tasks: c.tasks.map((t) => ({ id: t.id, title: t.title, description: t.description, kind: t.kind, action: { label: t.actionLabel, href: t.actionHref } })),
    };
  }
  async prescription(patientId: string) {
    const r = await this.prisma.prescription.findFirst({ where: { patientId, case: { status: { not: 'cancelled' } } }, orderBy: { createdAt: 'desc' } });
    return r && { id: r.id, name: r.name, pharmacy: r.pharmacy, directions: r.directions, quantity: r.quantity, daysSupply: r.daysSupply, refillsRemaining: r.refillsRemaining, image: r.image };
  }
  async orders(patientId: string) {
    const rows = await this.prisma.order.findMany({ where: { patientId }, orderBy: [{ case: { createdAt: 'desc' } }, { sequenceNumber: 'asc' }, { seq: 'asc' }] });
    return rows.map((o) => ({
      id: o.id, number: orderNumber(o.seq), sequence: `${o.sequenceNumber} of ${o.sequenceTotal}`, productName: o.productName, status: orderStatus(o.status),
      ...(o.scheduledFor && { scheduledFor: isoDate(o.scheduledFor) }), ...(o.trackingNumber && { trackingNumber: o.trackingNumber }), ...(o.trackingUrl && { trackingUrl: o.trackingUrl }),
    }));
  }

  async refill(patientId: string, b: z.output<typeof refillSchema>) {
    const rx = await this.prisma.prescription.findFirst({ where: { id: b.prescriptionId, patientId }, include: { case: true } });
    if (!rx) throw notFound();
    const no = (m: string) => conflict('REFILL_NOT_ALLOWED', m);
    if (rx.case.status === 'cancelled' || rx.refillsRemaining < 1) throw no('This prescription has no refills left. Message your care team.');
    const urgent = b.sideEffects === 'significant';
    let r;
    try {
      r = await this.prisma.refillRequest.create({
        data: { patientId, prescriptionId: rx.id, urgent, confirmedAt: new Date(), detailsEnc: encryptJson({ weight: b.weight, sideEffects: b.sideEffects, sideEffectDetails: b.sideEffectDetails, adherence: b.adherence, notes: b.notes }) },
      });
    } catch (e) {
      if (isUniqueError(e)) throw no('You already have a refill request in review.');
      throw e;
    }
    await this.settings.notifyStaff(
      urgent ? 'escalationSupport' : 'operationsSupport',
      urgent ? 'URGENT: refill check-in reports significant side effects' : 'New refill request',
      [`Case ${caseId(rx.case.number)}. Open the case to read the check-in, then follow up in the care platform.`],
      `/admin/cases/${caseId(rx.case.number)}`,
    );
    return { id: r.id, status: r.status };
  }

  // ── Documents ──

  async documents(patientId: string) {
    const [docs, requests] = await Promise.all([
      this.prisma.document.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.documentRequest.findMany({ where: { patientId, status: 'open' }, orderBy: { createdAt: 'asc' } }),
    ]);
    return {
      documents: docs.map((d) => ({ id: d.id, name: d.name, type: d.type, status: { label: d.statusLabel, tone: d.statusTone }, action: d.action })),
      requests: requests.map((r) => ({ id: r.id, title: r.title, description: r.description })),
    };
  }

  async answerRequest(patientId: string, id: string, fileId: string) {
    const r = await this.prisma.documentRequest.findFirst({ where: { id, patientId } });
    if (!r) throw notFound();
    const document = await this.prisma.$transaction(async (tx) => {
      const open = await tx.documentRequest.updateMany({ where: { id, status: 'open' }, data: { status: 'submitted' } });
      if (!open.count) throw conflict('ALREADY_SUBMITTED', 'This request was already answered.');
      const [f] = await this.files.claim(tx, [fileId], 'document_request', { patientId }, patientId, 'fileId');
      const type = { drivers_license: "Driver's license", intro_video: 'Intro video', file: 'Patient upload' }[r.kind];
      const d = await tx.document.create({ data: { patientId, fileId: f.id, caseId: r.caseId, name: f.name, type, statusLabel: 'Ready · Scanned', statusTone: 'success', action: 'View' } });
      await tx.documentRequest.update({ where: { id }, data: { documentId: d.id } });
      if (r.caseId) await tx.patientTask.updateMany({ where: { caseId: r.caseId, key: r.kind, completedAt: null }, data: { completedAt: new Date() } });
      return d;
    });
    await this.jobs.tryAdd('mdi.send-document', { requestId: id });
    return { documentId: document.id, requestStatus: 'submitted' };
  }

  async download(patientId: string, id: string, actor: Actor) {
    const d = await this.prisma.document.findFirst({ where: { id, patientId }, include: { file: true } });
    if (!d || d.file.scanStatus !== 'clean') throw notFound();
    await this.audit.log(actor, 'download', 'document', d.id);
    return { url: await this.storage.link(d.file, d.action === 'View'), expiresInSeconds: LINK_SECONDS };
  }
}
