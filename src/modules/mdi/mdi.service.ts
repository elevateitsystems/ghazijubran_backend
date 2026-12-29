import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { CaseStatus, DocumentRequestKind, FileObject, Prisma } from '@prisma/client';
import { decrypt, decryptJson, encrypt } from '../../common/crypto';
import { ApiError, conflict, notFound } from '../../common/errors';
import { RedisService } from '../../common/redis';
import { SettingsService } from '../../common/settings';
import { isoDate } from '../../common/time';
import { env } from '../../config/env';
import { JobsService } from '../../jobs/jobs';
import { MailService } from '../../mail/mail';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../storage/storage';
import { HealthRecord } from '../intake/intake.schema';
import { StoredAnswer } from '../intake/questionnaire';
import { caseId } from '../portal/labels';
import { MdiClient, MdiError } from './mdi.client';
import { caseQuestions, caseStatus, genderCode, healthFields, messageAuthor, orderStatusFrom, patientFields } from './mdi.mapping';

const STUCK_MS = 10 * 60_000;
const NOTES: Record<CaseStatus, string> = {
  created: 'Your visit was submitted.',
  assigned: 'A provider was assigned to your case.',
  waiting: 'Your provider needs something from you.',
  support: 'Our support team is reviewing your case.',
  approved: 'Your provider approved treatment.',
  processing: 'Your prescription was sent to the pharmacy.',
  completed: 'The review is complete.',
  cancelled: 'This case was closed.',
};
const REQUESTS: Record<string, { kind: DocumentRequestKind; title: string; description: string; action: string }> = {
  drivers_license_requested: { kind: 'drivers_license', title: "Upload driver's license", description: 'Requested by your provider to verify your identity.', action: 'Upload' },
  intro_video_requested: { kind: 'intro_video', title: 'Intro video requested', description: 'Upload a short 15-second video showing your face and saying your full name and date of birth.', action: 'Upload' },
  file_upload_requested: { kind: 'file', title: 'File requested', description: 'Your provider asked for a file. See your messages for details.', action: 'Upload' },
};
type Json = Record<string, any>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

/**
 * MD Integrations owns clinicians, reviews, prescriptions and pharmacy orders.
 * We send the intake, then copy the current state back. Webhooks only say that
 * something changed; the details are always fetched again from MDI.
 */
@Injectable()
export class MdiService implements OnModuleInit {
  private readonly log = new Logger('MDI');

  constructor(
    private readonly client: MdiClient,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly jobs: JobsService,
    private readonly mail: MailService,
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  get enabled() {
    return env().MDI_ENABLED;
  }

  onModuleInit() {
    const on = <T>(f: (d: T) => Promise<unknown>) => (d: T) => (this.enabled ? f(d) : Promise.resolve());
    this.jobs.handle('mdi.submit-case', on<{ caseId: string }>((d) => this.submit(d.caseId)));
    this.jobs.handle('mdi.refresh-case', on<{ caseId: string }>((d) => this.refresh(d.caseId)));
    this.jobs.handle('mdi.sync-messages', on<{ patientId: string }>((d) => this.syncMessages(d.patientId)));
    this.jobs.handle('mdi.send-message', on<{ messageId: string }>((d) => this.sendMessage(d.messageId)));
    this.jobs.handle('mdi.update-patient', on<{ patientId: string }>((d) => this.updatePatient(d.patientId)));
    this.jobs.handle('mdi.send-document', on<{ requestId: string }>((d) => this.sendDocument(d.requestId)));
    this.jobs.every('mdi.reconcile', 600_000, () => (this.enabled ? this.reconcile() : Promise.resolve()));
  }

  // ── Sending ──

  private async profile(patientId: string) {
    const p = await this.prisma.patientProfile.findUniqueOrThrow({ where: { id: patientId }, include: { user: true, state: true } });
    return { p, fields: patientFields({ ...p, email: p.user.email, stateName: p.state.name }) };
  }

  private async upload(f: FileObject): Promise<string> {
    if (f.mdiFileId) return f.mdiFileId;
    const mdiFileId = await this.client.uploadFile(f.name, f.mimeType, await this.storage.get(f.storageKey));
    await this.prisma.fileObject.update({ where: { id: f.id }, data: { mdiFileId } });
    return mdiFileId;
  }

  async submit(id: string) {
    // One worker at a time. A case left in "sending" by a crash becomes free again.
    const claimed = await this.prisma.case.updateMany({
      where: { id, mdiCaseId: null, OR: [{ mdiState: 'pending' }, { mdiState: 'sending', updatedAt: { lt: new Date(Date.now() - STUCK_MS) } }] },
      data: { mdiState: 'sending' },
    });
    if (!claimed.count) return;
    const c = await this.prisma.case.findUniqueOrThrow({ where: { id }, include: { intake: { include: { product: true } } } });
    const ref = caseId(c.number);
    try {
      const intake = c.intake!;
      if (!intake.product.mdiOfferingId) throw new MdiError(422, 'offering', [`${intake.productSlug} has no MDI offering ID`]);
      // An earlier try may have worked without us hearing back. Never create the case twice.
      const existing = await this.client.caseByExternalId(ref);
      const mdiCaseId = (existing ?? (await this.create(c.patientId, ref, intake))).case_id as string;
      await this.prisma.case.update({ where: { id }, data: { mdiCaseId, mdiState: 'synced', mdiError: null } });
    } catch (e) {
      const permanent = e instanceof MdiError && e.permanent;
      await this.prisma.case.update({ where: { id }, data: { mdiState: permanent ? 'failed' : 'pending', mdiError: e instanceof MdiError ? e.message : (e as Error).name } });
      if (!permanent) throw e;
      this.log.error(`${ref} was not accepted: ${(e as Error).message}`);
      await this.settings.notifyStaff('operationsSupport', `${ref} could not be sent to the care platform`, [`${ref} needs attention before a provider can review it.`], `/admin/cases/${ref}`);
      return;
    }
    await this.jobs.tryAdd('mdi.refresh-case', { caseId: id });
  }

  private async create(patientId: string, ref: string, intake: Prisma.IntakeGetPayload<{ include: { product: true } }>) {
    const { p, fields } = await this.profile(patientId);
    const answers = decryptJson<StoredAnswer[]>(intake.answersEnc);
    const labIds = answers.filter((a) => a.type === 'file').map((a) => a.value as string);
    const files = await this.prisma.fileObject.findMany({ where: { id: { in: [intake.idFileId, ...labIds] } } });
    const mdiFiles = new Map<string, string>();
    for (const f of files) mdiFiles.set(f.id, await this.upload(f));

    const patient = { ...fields, ...healthFields(decryptJson<HealthRecord>(intake.healthEnc)), driver_license_id: mdiFiles.get(intake.idFileId) };
    let mdiPatientId = p.mdiPatientId;
    if (mdiPatientId) await this.client.updatePatient(mdiPatientId, patient);
    else {
      const made = await this.client.createPatient({ ...patient, date_of_birth: isoDate(p.dateOfBirth), gender: genderCode(p.gender), external_id: p.id });
      mdiPatientId = made.patient_id as string;
      await this.prisma.patientProfile.update({ where: { id: p.id }, data: { mdiPatientId } });
    }
    return this.client.createCase({
      patient_id: mdiPatientId,
      external_id: ref,
      is_video_consult_required: intake.requiresVideoVisit,
      case_offerings: [{ offering_id: intake.product.mdiOfferingId }],
      case_files: labIds.map((l) => mdiFiles.get(l)).filter(Boolean),
      case_questions: caseQuestions(answers),
    });
  }

  private async updatePatient(patientId: string) {
    const { p, fields } = await this.profile(patientId);
    if (p.mdiPatientId) await this.client.updatePatient(p.mdiPatientId, fields);
  }

  private async sendDocument(requestId: string) {
    const r = await this.prisma.documentRequest.findUnique({ where: { id: requestId }, include: { document: { include: { file: true } }, patient: true } });
    if (!r?.document || !r.patient.mdiPatientId) return;
    const file = await this.upload(r.document.file);
    if (r.kind === 'drivers_license') await this.client.updatePatient(r.patient.mdiPatientId, { driver_license_id: file });
    else if (r.kind === 'intro_video') await this.client.updatePatient(r.patient.mdiPatientId, { intro_video_id: file });
    const c = r.caseId && (await this.prisma.case.findUnique({ where: { id: r.caseId } }));
    if (r.kind === 'file' && c && c.mdiCaseId) await this.client.attachFile(c.mdiCaseId, file);
  }

  private async sendMessage(messageId: string) {
    const m = await this.prisma.message.findUnique({ where: { id: messageId }, include: { attachments: { include: { file: true } }, thread: { include: { patient: true } } } });
    if (!m || m.delivery !== 'pending' || m.deletedAt || !m.thread.patient.mdiPatientId) return;
    // The job and the 10-minute sweep must not both send it.
    const lock = `mdi-send:${m.id}`;
    if (!(await this.redis.client.set(lock, '1', 'EX', 300, 'NX'))) return;
    try {
      const files = [];
      for (const a of m.attachments) files.push(await this.upload(a.file));
      const sent = await this.client.sendMessage(m.thread.patient.mdiPatientId, decrypt(m.bodyEnc), files);
      await this.prisma.message.updateMany({ where: { id: m.id, mdiId: null }, data: { delivery: 'sent', mdiId: sent.id as string } });
    } catch (e) {
      if (!(e instanceof MdiError)) {
        await this.redis.client.del(lock);
        throw e;
      }
      // With no answer, sending again could show the clinician the same message twice.
      if (e.permanent || e.status === null) {
        await this.prisma.message.update({ where: { id: m.id }, data: { delivery: 'failed' } });
        await this.settings.notifyStaff('escalationSupport', 'A patient message may not have reached the clinician', [`Message reference: ${m.id}. Please check it in the care platform.`]);
        return;
      }
      await this.redis.client.del(lock);
      throw e;
    }
  }

  async videoLink(patientId: string): Promise<string> {
    const c = await this.prisma.case.findFirst({ where: { patientId, status: { notIn: ['completed', 'cancelled'] } }, orderBy: { createdAt: 'desc' } });
    if (!c || c.sync !== 'live') throw notFound();
    if (!this.enabled || !c.mdiCaseId) throw conflict('VIDEO_NOT_READY', 'Your video visit is not ready yet.');
    try {
      const url = (await this.client.videoLink(c.mdiCaseId)).video_consult_url;
      if (new URL(url).protocol !== 'https:') throw new Error('Unexpected link');
      return url;
    } catch (e) {
      if (e instanceof MdiError && e.permanent) throw conflict('VIDEO_NOT_READY', 'Your video visit is not ready yet.');
      throw new ApiError(503, 'TRY_AGAIN', 'Please try again in a moment.');
    }
  }

  // ── Receiving ──

  async refresh(id: string) {
    const c = await this.prisma.case.findUnique({ where: { id }, include: { patient: { include: { user: true } }, intake: { include: { product: true } } } });
    if (!c?.mdiCaseId) return;
    const fetchedAt = new Date();
    const mdi = c.mdiCaseId;
    const [remote, statuses, rx, orderGroups, notes] = await Promise.all([
      this.client.getCase(mdi), this.client.caseStatuses(mdi), this.client.prescriptions(mdi), this.client.orders(mdi), this.client.notes(mdi),
    ]);
    const byTime = (key: string) => (a: Json, b: Json) => Date.parse(b[key]) - Date.parse(a[key]);
    const latest = [...list(statuses)].sort(byTime('created_at'))[0] ?? (remote.case_status as Json | undefined);
    const status = caseStatus(latest?.name) ?? c.status;
    if (latest?.name && !caseStatus(latest.name)) this.log.warn('MDI sent a case status that is not known here');
    const onHold = latest?.hold_status === true;
    const clinician = ((remote.case_assignment as Json | undefined)?.clinician ?? (remote.patient as Json | undefined)?.clinician) as Json | undefined;
    const note = [...list(notes)].sort(byTime('created_at'))[0]?.text as string | undefined;
    const vouched = remote.patient as Json | undefined;
    const score = vouched?.vouched_score == null || vouched.vouched_score === '' ? NaN : Number(vouched.vouched_score);
    const verified = [true, 'true', '1', 1].includes(vouched?.is_vouched_verified as never);

    const applied = await this.prisma.$transaction(async (tx) => {
      // Skip if a newer copy was already saved while this one was being fetched.
      const fresh = await tx.case.updateMany({ where: { id, OR: [{ mdiSyncedAt: null }, { mdiSyncedAt: { lt: fetchedAt } }] }, data: { mdiSyncedAt: fetchedAt } });
      if (!fresh.count) return { status: false, any: false };
      const before = await tx.case.findUniqueOrThrow({ where: { id } });
      await tx.case.update({
        where: { id },
        data: {
          status, onHold,
          holdReason: onHold ? String(latest?.reason || NOTES.waiting) : null,
          clinicianMdiId: (clinician?.clinician_id as string) ?? null,
          clinicianName: clinician ? [clinician.first_name, clinician.last_name].filter(Boolean).join(' ') || (clinician.full_name as string) || null : null,
          clinicianSuffix: (clinician?.suffix as string) ?? null,
          sync: remote.is_sync === true || before.sync === 'live' ? 'live' : 'async',
          clinicalNoteEnc: note ? encrypt(note) : before.clinicalNoteEnc,
        },
      });
      if (before.status !== status) await tx.caseStatusHistory.create({ data: { caseId: id, status, note: NOTES[status], at: latest?.created_at ? new Date(latest.created_at as string) : fetchedAt } });
      if (status === 'cancelled') await tx.subscription.updateMany({ where: { caseId: id, status: 'pending' }, data: { status: 'cancelled' } });
      if (['approved', 'processing', 'completed', 'cancelled'].includes(status)) await tx.patientTask.updateMany({ where: { caseId: id, kind: 'video', completedAt: null }, data: { completedAt: fetchedAt } });
      if (verified || !Number.isNaN(score))
        await tx.patientProfile.update({ where: { id: c.patientId }, data: { ...(verified && { idVerificationStatus: 'verified' }), ...(!Number.isNaN(score) && { idVerificationScore: Math.round(score <= 1 ? score * 100 : score) }) } });

      for (const r of list(rx)) {
        const data = {
          name: String(r.name || c.productName), pharmacy: String(r.pharmacy_name || 'Partner pharmacy'), directions: String(r.directions || 'Follow the instructions from your provider.'),
          quantity: [r.quantity, r.dispense_unit_name].filter(Boolean).join(' ') || '—', daysSupply: r.days_supply ? `${r.days_supply} days` : '—', refillsRemaining: Math.max(0, Number(r.refills) || 0),
        };
        await tx.prescription.upsert({ where: { mdiId: String(r.case_prescription_id) }, create: { ...data, mdiId: String(r.case_prescription_id), caseId: id, patientId: c.patientId, image: c.intake?.product.image ?? '' }, update: data });
      }
      for (const o of list(orderGroups).flatMap((g) => list(g.orders))) {
        const s = orderStatusFrom(o.status);
        if (!s) continue;
        const url = typeof o.tracking_url === 'string' && o.tracking_url.startsWith('https://') ? o.tracking_url : null;
        const day = o.date && !Number.isNaN(Date.parse(o.date as string)) ? new Date(new Date(o.date as string).toISOString().slice(0, 10)) : null;
        const data = { status: s, scheduledFor: day, trackingNumber: (o.tracking_number as string) || null, trackingUrl: url, sequenceNumber: Number(o.sequence_number) || 1, sequenceTotal: Number(o.sequence_total) || 1 };
        await tx.order.upsert({ where: { mdiId: String(o.id) }, create: { ...data, mdiId: String(o.id), caseId: id, patientId: c.patientId, productName: c.productName }, update: data });
      }
      return { status: before.status !== status, any: before.status !== status || before.onHold !== onHold };
    });
    if (applied.status && ['approved', 'processing', 'completed'].includes(status)) await this.jobs.tryAdd('payments.charge', { caseId: id });
    if (applied.any && c.patient.emailOptIn)
      await this.mail.queue({ to: c.patient.user.email, subject: 'There is an update in your ClinicsRx portal', lines: [`Hi ${c.patient.firstName},`, 'Sign in to see the latest on your visit.'], link: { label: 'Open your portal', path: '/portal/case' } });
  }

  async syncMessages(patientId: string) {
    const p = await this.prisma.patientProfile.findUnique({ where: { id: patientId }, include: { user: true } });
    if (!p?.mdiPatientId) return;
    const remote = list(await this.client.messages(p.mdiPatientId)).sort((a, b) => Date.parse(a.created_at as string) - Date.parse(b.created_at as string));
    if (!remote.length) return;
    let added = 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`messages:${patientId}`}))`;
      const thread =
        (await tx.messageThread.findFirst({ where: { patientId, inbox: 'clinician' } })) ??
        (await tx.messageThread.create({ data: { patientId, inbox: 'clinician', subject: 'Your clinician' } }));
      const known = await tx.message.findMany({ where: { threadId: thread.id } });
      for (const m of remote) {
        const mdiId = String(m.id);
        const have = known.find((k) => k.mdiId === mdiId);
        if (have) {
          if (m.deleted_at && !have.deletedAt) await tx.message.update({ where: { id: have.id }, data: { deletedAt: new Date(m.deleted_at as string) } });
          continue;
        }
        if (m.deleted_at) continue;
        const author = messageAuthor(m.user_type);
        const text = String(m.text ?? '');
        // Our own message, seen here before its MDI number was saved.
        const own = author === 'patient' && known.find((k) => k.author === 'patient' && !k.mdiId && k.delivery !== 'local' && decrypt(k.bodyEnc) === text);
        if (own) {
          own.mdiId = mdiId;
          await tx.message.update({ where: { id: own.id }, data: { mdiId, delivery: 'sent' } });
          continue;
        }
        await tx.message.create({ data: { threadId: thread.id, author, authorName: String(m.user_name || (author === 'patient' ? `${p.firstName} ${p.lastName}` : author === 'system' ? 'ClinicsRx' : 'Your clinician')), bodyEnc: encrypt(text), sentAt: new Date(m.created_at as string), mdiId, delivery: 'sent' } });
        if (author !== 'patient') added++;
      }
      await tx.messageThread.update({ where: { id: thread.id }, data: { lastMessageAt: new Date(remote[remote.length - 1].created_at as string) } });
    }, { timeout: 30_000 });
    const s = await this.settings.get();
    if (added && s.emailPatientOnMessage && p.emailOptIn)
      await this.mail.queue({ to: p.user.email, subject: 'You have a new message in ClinicsRx', lines: [`Hi ${p.firstName},`, 'Your care team sent you a message. Sign in to read it.'], link: { label: 'Read your message', path: '/portal/messages' } });
  }

  private async requestDocument(type: string, patientId: string, id: string | undefined) {
    const r = REQUESTS[type];
    const open = await this.prisma.documentRequest.findFirst({ where: { patientId, kind: r.kind, status: 'open' } });
    if (open) return;
    await this.prisma.documentRequest.create({ data: { patientId, caseId: id, kind: r.kind, title: r.title, description: r.description } });
    if (id)
      await this.prisma.patientTask.upsert({
        where: { caseId_key: { caseId: id, key: r.kind } },
        create: { caseId: id, key: r.kind, kind: 'upload', title: r.title, description: r.description, actionLabel: r.action, actionHref: '/portal/documents' },
        update: { completedAt: null },
      });
  }

  /**
   * The docs define only `timestamp` and `event_type`, and allow extra fields.
   * With an ID we update that record; without one we check every open case.
   */
  async handleEvent(raw: string): Promise<boolean> {
    if (!this.enabled) return false;
    const e = JSON.parse(raw) as Json;
    const type = String(e.event_type ?? '');
    const mdiCase = e.case_id ?? e.case?.case_id;
    const mdiPatient = e.patient_id ?? e.patient?.patient_id;
    const c = typeof mdiCase === 'string' ? await this.prisma.case.findUnique({ where: { mdiCaseId: mdiCase } }) : null;
    const p = typeof mdiPatient === 'string' ? await this.prisma.patientProfile.findUnique({ where: { mdiPatientId: mdiPatient } }) : null;
    const patientId = c?.patientId ?? p?.id;
    if (!c && !patientId) {
      if (mdiCase || mdiPatient) return false; // someone else's record
      if (REQUESTS[type]) await this.settings.notifyStaff('operationsSupport', 'The care platform asked a patient for a document', ['The notice did not say which patient. Please check the care platform.']);
      // Many of these can arrive together; one full check covers them.
      if (await this.redis.client.set('mdi-check', '1', 'EX', 30, 'NX')) await this.reconcile();
      return true;
    }
    if (REQUESTS[type]) {
      const target = c ?? (await this.prisma.case.findFirst({ where: { patientId, status: { notIn: ['completed', 'cancelled'] } }, orderBy: { createdAt: 'desc' } }));
      await this.requestDocument(type, patientId!, target?.id);
    }
    if (type.startsWith('message')) await this.syncMessages(patientId!);
    else if (c) await this.refresh(c.id);
    else for (const x of await this.prisma.case.findMany({ where: { patientId, mdiCaseId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 5 })) await this.refresh(x.id);
    return true;
  }

  /** Every 10 minutes: resend what is waiting and re-read open cases, oldest first. */
  async reconcile() {
    const unsent = await this.prisma.case.findMany({
      where: { mdiCaseId: null, OR: [{ mdiState: 'pending' }, { mdiState: 'sending', updatedAt: { lt: new Date(Date.now() - STUCK_MS) } }] }, take: 100, select: { id: true },
    });
    for (const c of unsent) await this.jobs.tryAdd('mdi.submit-case', { caseId: c.id });
    const open = await this.prisma.case.findMany({
      where: { mdiCaseId: { not: null }, OR: [{ status: { notIn: ['completed', 'cancelled'] } }, { status: 'completed', orders: { some: { status: { notIn: ['delivered', 'cancelled'] } } } }] },
      orderBy: { mdiSyncedAt: { sort: 'asc', nulls: 'first' } }, take: 200, select: { id: true, patientId: true },
    });
    for (const c of open) await this.jobs.tryAdd('mdi.refresh-case', { caseId: c.id });
    for (const id of new Set(open.map((c) => c.patientId))) await this.jobs.tryAdd('mdi.sync-messages', { patientId: id });
    const documents = await this.prisma.documentRequest.findMany({ where: { status: 'submitted', patient: { mdiPatientId: { not: null } }, document: { file: { mdiFileId: null } } }, take: 100, select: { id: true } });
    for (const d of documents) await this.jobs.tryAdd('mdi.send-document', { requestId: d.id });
    const messages = await this.prisma.message.findMany({ where: { delivery: 'pending', deletedAt: null, sentAt: { lt: new Date(Date.now() - 120_000) } }, take: 100, select: { id: true } });
    for (const m of messages) await this.jobs.tryAdd('mdi.send-message', { messageId: m.id });
  }
}
