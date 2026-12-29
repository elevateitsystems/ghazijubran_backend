import { Body, Controller, Get, HttpCode, Injectable, Module, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CaseStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { Access, Auth, CurrentActor } from '../../common/access';
import { Actor, AuditService } from '../../common/audit';
import { decrypt, decryptJson } from '../../common/crypto';
import { conflict, notFound } from '../../common/errors';
import { Paged } from '../../common/http';
import { AuthContext } from '../../common/session';
import { SettingsService } from '../../common/settings';
import { isoDate } from '../../common/time';
import { BodyDoc, email, optional, paging, uuidParam, zod } from '../../common/validation';
import { JobsService } from '../../jobs/jobs';
import { PrismaService } from '../../prisma/prisma.service';
import { HealthRecord } from '../intake/intake.schema';
import { StoredAnswer } from '../intake/questionnaire';
import { genderCode } from '../mdi/mdi.mapping';
import { caseId, caseNumber, genderLabel, orderNumber, orderStatus, patientStatus, phoneLabel } from '../portal/labels';

const patientsQuery = z.object({ q: optional(z.string().trim().max(100)), status: optional(z.enum(['active', 'at-risk', 'inactive'])), idStatus: optional(z.enum(['verified', 'pending'])), ...paging });
const casesQuery = z.object({ status: optional(z.nativeEnum(CaseStatus)), state: optional(z.string().regex(/^[A-Z]{2}$/)), tag: optional(z.string().max(50)), sync: optional(z.enum(['async', 'live'])), ...paging });
const requestsQuery = z.object({ status: z.enum(['requested', 'done', 'rejected']).default('requested'), ...paging });
const resolveSchema = z.object({ outcome: z.enum(['done', 'rejected']) });
const notificationsSchema = z.object({ emailPatientOnMessage: z.boolean(), emailSupportOnInternal: z.boolean(), smsPatients: z.boolean() });
const blankOrEmail = z.union([z.literal(''), email]);
const emailsSchema = z.object({ customerSupport: email, operationsSupport: blankOrEmail, escalationSupport: blankOrEmail });

const TABS: [string, CaseStatus | 'all'][] = [['All', 'all'], ['Submitted', 'created'], ['With a provider', 'assigned'], ['Action needed', 'waiting'], ['Support', 'support'], ['Approved', 'approved'], ['Processing', 'processing']];
const day = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }).format(d);
const patientInclude = { user: true, cases: { orderBy: { createdAt: 'desc' } } } satisfies Prisma.PatientProfileInclude;
type Patient = Prisma.PatientProfileGetPayload<{ include: typeof patientInclude }>;
const rowInclude = { patient: true, history: { orderBy: { at: 'desc' }, take: 1 } } satisfies Prisma.CaseInclude;
type CaseRow = Prisma.CaseGetPayload<{ include: typeof rowInclude }>;

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
  ) {}

  private casesLabel(cases: { status: CaseStatus }[]) {
    const n = (f: (s: CaseStatus) => boolean) => cases.filter((c) => f(c.status)).length;
    const waiting = n((s) => s === 'waiting');
    const active = n((s) => !['waiting', 'completed', 'cancelled'].includes(s));
    const closed = n((s) => s === 'completed' || s === 'cancelled');
    return [active && `${active} active`, waiting && `${waiting} waiting`, closed && !active && !waiting && `${closed} closed`].filter(Boolean).join(', ') || 'None';
  }
  private patientRow(p: Patient) {
    return {
      id: p.id, name: `${p.firstName} ${p.lastName}`, email: p.user.email, phone: phoneLabel(p.phone), state: p.stateCode, status: patientStatus(p.status),
      idVerification: { status: p.idVerificationStatus, ...(p.idVerificationScore !== null && { score: p.idVerificationScore }) }, casesLabel: this.casesLabel(p.cases),
    };
  }

  async patients(q: z.output<typeof patientsQuery>, actor: Actor) {
    const words = q.q?.split(/\s+/).filter(Boolean) ?? [];
    const has = (contains: string) => ({ contains: contains.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const });
    const where: Prisma.PatientProfileWhereInput = {
      status: q.status && (q.status === 'at-risk' ? 'at_risk' : q.status),
      idVerificationStatus: q.idStatus,
      AND: words.map((w) => ({ OR: [{ firstName: has(w) }, { lastName: has(w) }, { user: { email: has(w) } }] })),
    };
    const [rows, total] = await Promise.all([
      this.prisma.patientProfile.findMany({ where, include: patientInclude, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.patientProfile.count({ where }),
    ]);
    await this.audit.log(actor, 'list', 'patient', rows.map((r) => r.id));
    return new Paged(rows.map((r) => this.patientRow(r)), { page: q.page, pageSize: q.pageSize, total });
  }

  async patient(id: string, actor: Actor) {
    const p = await this.prisma.patientProfile.findUnique({ where: { id }, include: patientInclude });
    if (!p) throw notFound();
    await this.audit.log(actor, 'read', 'patient', id);
    const h = p.healthEnc ? decryptJson<HealthRecord>(p.healthEnc) : null;
    const cm = h && Math.round((h.heightFt * 12 + h.heightIn) * 2.54);
    return {
      ...this.patientRow(p),
      dateOfBirth: isoDate(p.dateOfBirth), gender: `${genderLabel(p.gender)} (${genderCode(p.gender)})`,
      address: [p.line1, p.line2, p.city, `${p.stateCode} ${p.zip}`].filter(Boolean).join(', '),
      vitals: h ? [`${h.heightFt}'${h.heightIn}" (${cm} cm)`, `${h.weightLb} lbs (${(h.weightLb * 0.45359237).toFixed(1)} kg)`, h.bpSystolic && `BP ${h.bpSystolic}/${h.bpDiastolic}`].filter(Boolean).join(' · ') : '',
      optIns: `Email ${p.emailOptIn ? 'ON' : 'OFF'} · SMS ${p.smsOptIn ? 'ON' : 'OFF'}`,
      medications: h?.medications ?? '', conditions: h?.conditions ?? '', allergies: h?.allergies ?? '',
      caseIds: p.cases.map((c) => caseId(c.number)),
    };
  }

  private caseRow(c: CaseRow) {
    return {
      id: caseId(c.number), patientId: c.patientId, patientName: `${c.patient.firstName} ${c.patient.lastName}`, state: c.stateCode,
      clinician: c.clinicianName ? [c.clinicianName, c.clinicianSuffix].filter(Boolean).join(', ') : 'Not assigned',
      productName: c.productName, status: c.status, onHold: c.onHold, sync: c.sync, tag: c.tag, updatedAt: c.history.reduce((d, h) => (h.at > d ? h.at : d), c.createdAt),
    };
  }

  async cases(q: z.output<typeof casesQuery>, actor: Actor) {
    const where: Prisma.CaseWhereInput = { status: q.status, stateCode: q.state, tag: q.tag, sync: q.sync };
    const [rows, total, groups, states, tags] = await Promise.all([
      this.prisma.case.findMany({ where, include: rowInclude, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.case.count({ where }),
      this.prisma.case.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.case.findMany({ distinct: ['stateCode'], select: { stateCode: true }, orderBy: { stateCode: 'asc' } }),
      this.prisma.case.findMany({ distinct: ['tag'], select: { tag: true }, orderBy: { tag: 'asc' } }),
    ]);
    await this.audit.log(actor, 'list', 'case', rows.map((r) => caseId(r.number)));
    const count = (v: CaseStatus | 'all') => groups.reduce((n, g) => n + (v === 'all' || g.status === v ? g._count._all : 0), 0);
    return new Paged(
      { cases: rows.map((r) => this.caseRow(r)), counts: TABS.map(([label, value]) => ({ label, value, count: count(value) })), filters: { states: states.map((s) => s.stateCode), tags: tags.map((t) => t.tag) } },
      { page: q.page, pageSize: q.pageSize, total },
    );
  }

  async case(id: string, actor: Actor) {
    const number = caseNumber(id);
    const c =
      number !== null &&
      (await this.prisma.case.findUnique({
        where: { number },
        include: { patient: true, intake: true, history: { orderBy: { at: 'asc' } }, orders: { orderBy: { sequenceNumber: 'asc' } }, subscription: { include: { payments: { orderBy: { attempt: 'desc' }, take: 1 } } }, prescriptions: { include: { refillRequests: { orderBy: { createdAt: 'desc' } } } } },
      }));
    if (!c) throw notFound();
    await this.audit.log(actor, 'read', 'case', id);
    const files = await this.prisma.document.findMany({ where: { caseId: c.id }, orderBy: { createdAt: 'asc' } });
    const answers = c.intake ? decryptJson<StoredAnswer[]>(c.intake.answersEnc) : [];
    const order = c.orders.find((o) => !['delivered', 'cancelled'].includes(o.status)) ?? c.orders.at(-1);
    return {
      ...this.caseRow(c),
      criticalAnswers: answers.filter((a) => a.critical).map((a) => ({ question: a.question, answer: `${a.answer}${a.details ? ` (${a.details})` : ''} — flagged as critical for provider review.` })),
      medications: c.intake ? decryptJson<HealthRecord>(c.intake.healthEnc).medications : '',
      clinicalNote: c.clinicalNoteEnc ? decrypt(c.clinicalNoteEnc) : '',
      files: files.map((f) => `${f.name} (${f.statusLabel.toLowerCase()})`).join(', '),
      order: order ? `#${orderNumber(order.seq)} · ${orderStatus(order.status)}` : 'No order yet',
      history: c.history.map((h) => `${h.status} (${day(h.at)})`).join(' → '),
      carePlatform: { state: c.mdiState, problem: c.mdiError },
      payment: c.subscription?.payments[0]?.status ?? 'none',
      refillRequests: c.prescriptions.flatMap((p) => p.refillRequests).map((r) => ({ id: r.id, status: r.status, urgent: r.urgent, createdAt: r.createdAt, ...decryptJson<object>(r.detailsEnc) })),
    };
  }

  /** Puts a case that MDI refused back in the queue, after the cause was fixed. */
  async resend(id: string, actor: Actor) {
    const number = caseNumber(id);
    const c = number !== null && (await this.prisma.case.findUnique({ where: { number } }));
    if (!c) throw notFound();
    const r = await this.prisma.case.updateMany({ where: { id: c.id, mdiState: 'failed', mdiCaseId: null }, data: { mdiState: 'pending', mdiError: null } });
    if (!r.count) throw conflict('NOT_FAILED', 'This case does not need to be sent again.');
    await this.audit.log(actor, 'resend', 'case', id);
    await this.jobs.tryAdd('mdi.submit-case', { caseId: c.id });
    return { id, queued: true };
  }

  async requests(q: z.output<typeof requestsQuery>, actor: Actor) {
    const where = { status: q.status };
    const [rows, total] = await Promise.all([
      this.prisma.subscriptionRequest.findMany({ where, orderBy: { createdAt: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { subscription: { include: { patient: true } } } }),
      this.prisma.subscriptionRequest.count({ where }),
    ]);
    await this.audit.log(actor, 'list', 'subscription-request', rows.map((r) => r.id));
    return new Paged(
      rows.map((r) => ({ id: r.id, number: r.number, type: r.type, months: r.months, reason: r.reason, status: r.status, createdAt: r.createdAt, planName: r.subscription.planName, patientId: r.subscription.patientId, patientName: `${r.subscription.patient.firstName} ${r.subscription.patient.lastName}` })),
      { page: q.page, pageSize: q.pageSize, total },
    );
  }

  /** Records the outcome. Refunds and stopping shipments are done in Stripe and the care platform. */
  async resolve(id: string, outcome: 'done' | 'rejected', a: AuthContext, actor: Actor) {
    const row = await this.prisma.subscriptionRequest.findUnique({ where: { id } });
    if (!row) throw notFound();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.subscriptionRequest.updateMany({ where: { id, status: 'requested' }, data: { status: outcome, resolvedAt: new Date(), resolvedById: a.userId } });
      if (!r.count) throw conflict('ALREADY_RESOLVED', 'This request was already handled.');
      if (outcome === 'done') await tx.subscription.update({ where: { id: row.subscriptionId }, data: { status: row.type === 'pause' ? 'paused' : 'cancelled' } });
    });
    await this.audit.log(actor, `request-${outcome}`, 'subscription-request', id);
    return { id, status: outcome };
  }

  async notifications() {
    const s = await this.settings.get();
    return { emailPatientOnMessage: s.emailPatientOnMessage, emailSupportOnInternal: s.emailSupportOnInternal, smsPatients: s.smsPatients };
  }
  async emails() {
    const s = await this.settings.get();
    return { customerSupport: s.customerSupport, operationsSupport: s.operationsSupport, escalationSupport: s.escalationSupport };
  }
  async save(data: Parameters<SettingsService['update']>[0], actor: Actor) {
    await this.settings.update(data);
    await this.audit.log(actor, 'update', 'settings');
  }
}

/** Staff can read clinical details but there is deliberately no way to change them here. */
@ApiTags('Admin')
@Access('admin')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @ApiOperation({ summary: 'ADM-01 Patients' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'status', required: false, enum: ['active', 'at-risk', 'inactive'] })
  @ApiQuery({ name: 'idStatus', required: false, enum: ['verified', 'pending'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @Get('patients')
  patients(@Query(zod(patientsQuery)) q: z.output<typeof patientsQuery>, @CurrentActor() actor: Actor) {
    return this.admin.patients(q, actor);
  }
  @ApiOperation({ summary: 'ADM-02 Patient detail' })
  @Get('patients/:id')
  patient(@Param('id', zod(uuidParam)) id: string, @CurrentActor() actor: Actor) {
    return this.admin.patient(id, actor);
  }
  @ApiOperation({ summary: 'ADM-03 Cases' })
  @ApiQuery({ name: 'status', required: false, enum: CaseStatus })
  @ApiQuery({ name: 'state', required: false })
  @ApiQuery({ name: 'tag', required: false })
  @ApiQuery({ name: 'sync', required: false, enum: ['async', 'live'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @Get('cases')
  cases(@Query(zod(casesQuery)) q: z.output<typeof casesQuery>, @CurrentActor() actor: Actor) {
    return this.admin.cases(q, actor);
  }
  @ApiOperation({ summary: 'ADM-04 Case detail' })
  @Get('cases/:id')
  case(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.admin.case(id, actor);
  }
  @ApiOperation({ summary: 'Send a refused case to the care platform again' })
  @HttpCode(200)
  @Post('cases/:id/resend')
  resend(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.admin.resend(id, actor);
  }
  @ApiOperation({ summary: 'Pause and cancellation requests' })
  @ApiQuery({ name: 'status', required: false, enum: ['requested', 'done', 'rejected'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @Get('subscription-requests')
  requests(@Query(zod(requestsQuery)) q: z.output<typeof requestsQuery>, @CurrentActor() actor: Actor) {
    return this.admin.requests(q, actor);
  }
  @ApiOperation({ summary: 'Close a pause or cancellation request' })
  @BodyDoc(resolveSchema)
  @HttpCode(200)
  @Post('subscription-requests/:id/resolve')
  resolve(@Param('id', zod(uuidParam)) id: string, @Body(zod(resolveSchema)) b: z.output<typeof resolveSchema>, @Auth() a: AuthContext, @CurrentActor() actor: Actor) {
    return this.admin.resolve(id, b.outcome, a, actor);
  }
  @ApiOperation({ summary: 'ADM-08 Read notification settings' })
  @Get('settings/notifications')
  notifications() {
    return this.admin.notifications();
  }
  @ApiOperation({ summary: 'ADM-09 Save notification settings' })
  @BodyDoc(notificationsSchema)
  @Put('settings/notifications')
  async saveNotifications(@Body(zod(notificationsSchema)) b: z.output<typeof notificationsSchema>, @CurrentActor() actor: Actor) {
    await this.admin.save(b, actor);
    return this.admin.notifications();
  }
  @ApiOperation({ summary: 'ADM-10 Read support emails' })
  @Get('settings/support-emails')
  emails() {
    return this.admin.emails();
  }
  @ApiOperation({ summary: 'ADM-11 Save support emails' })
  @BodyDoc(emailsSchema)
  @Put('settings/support-emails')
  async saveEmails(@Body(zod(emailsSchema)) b: z.output<typeof emailsSchema>, @CurrentActor() actor: Actor) {
    await this.admin.save(b, actor);
    return this.admin.emails();
  }
}

@Module({ controllers: [AdminController], providers: [AdminService] })
export class AdminModule {}
