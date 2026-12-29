import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { encryptJson, keyedHash, safeEqual } from '../../common/crypto';
import { conflict, invalid } from '../../common/errors';
import { AuthContext } from '../../common/session';
import { ageOn, dateIn, isoDate } from '../../common/time';
import { JobsService } from '../../jobs/jobs';
import { MailService } from '../../mail/mail';
import { isUniqueError, PrismaService } from '../../prisma/prisma.service';
import { SOLD_MONTHS } from '../catalog/catalog';
import { FileOwner, FilesService } from '../files/files';
import { PaymentsService } from '../payments/payments.service';
import { caseId } from '../portal/labels';
import { eligibilitySchema, HealthRecord, Submission } from './intake.schema';
import { checkAnswers, Question } from './questionnaire';

// Age is judged by the date in Hawaii, so nobody is let in hours before turning 18.
const today = () => dateIn(new Date(), 'Pacific/Honolulu');

@Injectable()
export class IntakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly payments: PaymentsService,
    private readonly jobs: JobsService,
    private readonly mail: MailService,
  ) {}

  async eligibility(q: z.output<typeof eligibilitySchema>) {
    const age = ageOn(q.dateOfBirth, today());
    if (age < 0 || age > 120) throw invalid({ dateOfBirth: 'Enter a valid date of birth.' });
    const state = await this.prisma.state.findUnique({ where: { code: q.stateCode } });
    if (!state) throw invalid({ stateCode: 'Choose your state.' });
    const reason = age < 18 ? 'age' : !state.available ? 'state' : null;
    return { eligible: !reason, reason, requiresVideoVisit: !reason && state.requiresVideoVisit };
  }

  /** Most specific match first: treatment, then category, then the general one. */
  async questionnaire(goal: string, product?: string) {
    if (!(await this.prisma.category.findUnique({ where: { slug: goal } }))) throw invalid({ goal: 'Choose a goal.' });
    const rows = await this.prisma.questionnaire.findMany({
      where: {
        active: true,
        OR: [{ productSlug: product ?? '' }, { productSlug: null, categorySlug: goal }, { productSlug: null, categorySlug: null }],
      },
      orderBy: { version: 'desc' },
    });
    const best = rows.find((r) => r.productSlug) ?? rows.find((r) => r.categorySlug) ?? rows[0];
    if (!best) throw new Error('No active questionnaire');
    return best;
  }

  async submit(b: Submission, owner: FileOwner, auth: AuthContext | undefined, ip: string | undefined, key?: string) {
    const payloadHash = keyedHash('intake', JSON.stringify(b));
    const replay = key && (await this.replay(key, payloadHash));
    if (replay) return replay;

    const eligible = await this.eligibility(b);
    if (!eligible.eligible)
      throw conflict('NOT_ELIGIBLE', eligible.reason === 'age' ? 'ClinicsRx is for adults 18 and older.' : 'ClinicsRx is not available in your state yet.');

    const errors: Record<string, string> = {};
    const product = await this.prisma.product.findUnique({ where: { slug: b.selection.productSlug }, include: { prices: true } });
    if (!product || product.categorySlug !== b.goal || product.pricingKind === 'unavailable') throw invalid({ 'selection.productSlug': 'Choose an available treatment.' });
    // The price always comes from our catalog, never from the browser.
    const months = b.selection.months ?? null;
    const price = months && SOLD_MONTHS.includes(months) ? product.prices.find((p) => p.months === months) : undefined;
    if (product.pricingKind === 'priced' && !price) errors['selection.months'] = 'Choose a plan length.';
    if (product.pricingKind === 'after_review' && months !== null) errors['selection.months'] = 'This plan is set after review.';
    const health = b.health;
    if (!['weight-management', 'hormone-therapy'].includes(b.goal)) health.bpSystolic = health.bpDiastolic = undefined;

    const expected = await this.questionnaire(b.goal, product.slug);
    const general = await this.questionnaire(b.goal);
    const used = [expected, general].find((q) => q.key === b.questionnaireId && q.version === b.questionnaireVersion);
    if (!used) throw conflict('QUESTIONNAIRE_CHANGED', 'The questions were updated. Please review them again.');
    const check = checkAnswers(used.questions as unknown as Question[], b.answers, today());
    Object.assign(errors, check.errors);
    if (Object.keys(errors).length) throw invalid(errors);
    if (check.stop) throw conflict('CRITICAL_ANSWER', 'Based on your answers, this treatment cannot be started online. Please speak with a doctor in person.');

    const record: HealthRecord = {
      heightFt: health.heightFt, heightIn: health.heightIn ?? 0, weightLb: health.weight,
      bpSystolic: health.bpSystolic, bpDiastolic: health.bpDiastolic,
      medications: health.medications, conditions: health.conditions, allergies: health.allergies, pregnant: health.pregnant === 'yes',
    };
    const needsCard = !!price && this.payments.enabled;
    const consentVersions = Object.fromEntries(
      (await this.prisma.legalPage.findMany({ where: { slug: { in: ['telehealth-consent', 'terms-of-service', 'privacy-policy'] } } })).map((p) => [p.slug, p.version]),
    );

    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const patientId = await this.patient(tx, b, auth, encryptJson(record));
        const now = new Date();
        const [idFile] = await this.files.claim(tx, [b.idFileId], 'intake_id', owner, patientId, 'idFileId');
        const labs = await this.files.claim(tx, check.fileIds, 'intake_lab', owner, patientId, 'answers');
        const intake = await tx.intake.create({
          data: {
            patientId, idempotencyKey: key, payloadHash, stateCode: b.stateCode, goal: b.goal, productSlug: product.slug, months,
            monthlyPriceCentsAtSubmit: price?.monthlyPriceCents, dueTodayCentsAtSubmit: price && price.monthlyPriceCents * price.months,
            questionnaireKey: used.key, questionnaireVersion: used.version,
            healthEnc: encryptJson(record), answersEnc: encryptJson(check.answers), hasCriticalAnswers: check.answers.some((a) => a.critical),
            idFileId: idFile.id, requiresVideoVisit: eligible.requiresVideoVisit,
            telehealthConsentAt: now, termsConsentAt: now, consentVersions, consentIp: ip,
          },
        });
        const c = await tx.case.create({
          data: {
            patientId, intakeId: intake.id, productSlug: product.slug, productName: product.name, tag: product.tag, stateCode: b.stateCode,
            sync: eligible.requiresVideoVisit ? 'live' : 'async', mdiState: needsCard ? 'awaiting_payment_method' : 'pending',
            history: { create: { status: 'created', note: 'Intake submitted.', at: now } },
            tasks: eligible.requiresVideoVisit
              ? { create: { key: 'video', kind: 'video', title: 'Video visit', description: 'Your state requires a short live video visit with your provider.', actionLabel: 'Join video visit', actionHref: '/portal/case' } }
              : undefined,
          },
        });
        const subscription = price
          ? await tx.subscription.create({
              data: { patientId, caseId: c.id, productSlug: product.slug, planName: `${product.name} — ${price.months}-Month Plan`, monthlyPriceCents: price.monthlyPriceCents, months: price.months },
            })
          : undefined;
        await tx.document.createMany({
          data: [
            { patientId, fileId: idFile.id, caseId: c.id, name: idFile.name, type: "Driver's license", statusLabel: 'Ready · Scanned', statusTone: 'success', action: 'View' },
            ...labs.map((f) => ({ patientId, fileId: f.id, caseId: c.id, name: f.name, type: 'Lab results', statusLabel: 'Ready · Scanned', statusTone: 'success' as const, action: 'Download' as const })),
          ],
        });
        return { intakeId: intake.id, case: c, subscriptionId: subscription?.id };
      }, { timeout: 15_000 });
    } catch (e) {
      // Two identical requests at once: the second fails on something the first
      // one just used (key, email or file) and returns the first one's result.
      const again = key && (await this.replay(key, payloadHash));
      if (again) return again;
      throw isUniqueError(e) ? this.signInFirst() : e;
    }

    if (!needsCard) await this.jobs.tryAdd('mdi.submit-case', { caseId: created.case.id });
    await this.mail.queue({
      to: b.details.email,
      subject: 'We received your ClinicsRx visit',
      lines: [`Hi ${b.details.firstName},`, 'Your online visit was received. Sign in with this email address to follow its progress and answer any questions.', 'You are charged only if a provider approves treatment.'],
      link: { label: 'Open your patient portal', path: '/portal' },
    });
    return this.result(created.intakeId);
  }

  private signInFirst() {
    return conflict('SIGN_IN_REQUIRED', 'An account with this email already exists. Sign in to continue.');
  }

  /** New people get an account. An existing account may only be used by its signed-in owner. */
  private async patient(tx: Prisma.TransactionClient, b: Submission, auth: AuthContext | undefined, healthEnc: string) {
    const d = b.details;
    const editable = {
      firstName: d.firstName, lastName: d.lastName, phone: d.phone ?? null, phoneType: d.phoneType ?? null,
      line1: d.line1, line2: d.line2 ?? null, city: d.city, zip: d.zip, emailOptIn: d.emailOptIn, smsOptIn: d.smsOptIn, healthEnc,
    };
    if (auth?.patientId) {
      const p = await tx.patientProfile.findUniqueOrThrow({ where: { id: auth.patientId }, include: { user: true } });
      if (p.user.email !== d.email) throw invalid({ 'details.email': 'Use the email address of your account.' });
      if (isoDate(p.dateOfBirth) !== b.dateOfBirth) throw invalid({ dateOfBirth: 'This does not match your account. Contact support to correct it.' });
      if (p.stateCode !== b.stateCode) throw invalid({ stateCode: 'This does not match your account. Contact support to correct it.' });
      await tx.patientProfile.update({ where: { id: p.id }, data: editable });
      return p.id;
    }
    if (await tx.user.findUnique({ where: { email: d.email } })) throw this.signInFirst();
    const user = await tx.user.create({
      data: {
        email: d.email,
        patient: { create: { ...editable, gender: d.gender === 'prefer-not' ? 'prefer_not' : d.gender, dateOfBirth: new Date(`${b.dateOfBirth}T00:00:00Z`), stateCode: b.stateCode } },
      },
      include: { patient: true },
    });
    return user.patient!.id;
  }

  private async replay(key: string, payloadHash: string) {
    const prior = await this.prisma.intake.findUnique({ where: { idempotencyKey: key } });
    if (!prior) return undefined;
    if (!safeEqual(prior.payloadHash, payloadHash)) throw conflict('IDEMPOTENCY_CONFLICT', 'This request was already used with different details.');
    return this.result(prior.id);
  }

  private async result(intakeId: string) {
    const i = await this.prisma.intake.findUniqueOrThrow({ where: { id: intakeId }, include: { case: { include: { subscription: true } } } });
    const c = i.case!;
    const waiting = c.mdiState === 'awaiting_payment_method' && c.subscription;
    return {
      submissionId: i.id,
      caseId: caseId(c.number),
      status: c.status,
      requiresVideoVisit: i.requiresVideoVisit,
      // The card is saved now with Stripe's own fields and charged only on approval.
      payment: waiting
        ? { required: true, clientSecret: await this.payments.setupSecret(c.subscription!.id), dueOnApproval: (i.dueTodayCentsAtSubmit ?? 0) / 100 }
        : { required: false, clientSecret: null, dueOnApproval: (i.dueTodayCentsAtSubmit ?? 0) / 100 },
    };
  }
}
