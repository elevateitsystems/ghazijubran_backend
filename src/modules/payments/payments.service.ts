import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import Stripe from 'stripe';
import { conflict } from '../../common/errors';
import { SettingsService } from '../../common/settings';
import { addMonths, dateIn } from '../../common/time';
import { env } from '../../config/env';
import { JobsService } from '../../jobs/jobs';
import { MailService } from '../../mail/mail';
import { isUniqueError, PrismaService } from '../../prisma/prisma.service';
import { caseId } from '../portal/labels';

/** Kept separate so tests can replace it. */
@Injectable()
export class StripeClient {
  private client?: Stripe;
  get api(): Stripe {
    return (this.client ??= new Stripe(env().STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 20_000 }));
  }
}

const APPROVED = ['approved', 'processing', 'completed'];

/**
 * The card is saved at intake and charged once, for the whole plan, when a
 * provider approves. There is no automatic renewal: that rule (Q7) is not agreed.
 */
@Injectable()
export class PaymentsService implements OnModuleInit {
  private readonly log = new Logger('Payments');

  constructor(
    private readonly stripe: StripeClient,
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly mail: MailService,
    private readonly settings: SettingsService,
  ) {}

  get enabled() {
    return env().STRIPE_ENABLED;
  }

  onModuleInit() {
    this.jobs.handle<{ caseId: string }>('payments.charge', ({ caseId: id }) => this.charge(id));
    this.jobs.every('payments.reconcile', 600_000, () => this.reconcile());
  }

  private async customer(patientId: string) {
    const p = await this.prisma.patientProfile.findUniqueOrThrow({ where: { id: patientId }, include: { user: true } });
    if (p.stripeCustomerId) return p.stripeCustomerId;
    // Stripe is told nothing about treatment.
    const c = await this.stripe.api.customers.create({ email: p.user.email, name: `${p.firstName} ${p.lastName}`, metadata: { patientId } }, { idempotencyKey: `customer_${patientId}` });
    await this.prisma.patientProfile.update({ where: { id: patientId }, data: { stripeCustomerId: c.id } });
    return c.id;
  }

  /** Secret for Stripe Elements to save a card. Null when Stripe cannot be reached; ask again. */
  async setupSecret(subscriptionId: string): Promise<string | null> {
    try {
      const s = await this.prisma.subscription.findUniqueOrThrow({ where: { id: subscriptionId } });
      if (s.stripeSetupIntentId) {
        const current = await this.stripe.api.setupIntents.retrieve(s.stripeSetupIntentId);
        if (!['succeeded', 'canceled'].includes(current.status)) return current.client_secret;
      }
      const intent = await this.stripe.api.setupIntents.create(
        { customer: await this.customer(s.patientId), usage: 'off_session', automatic_payment_methods: { enabled: true, allow_redirects: 'never' }, metadata: { subscriptionId } },
        { idempotencyKey: `setup_${subscriptionId}_${s.stripeSetupIntentId ?? 'first'}` },
      );
      await this.prisma.subscription.update({ where: { id: s.id }, data: { stripeSetupIntentId: intent.id } });
      return intent.client_secret;
    } catch (e) {
      this.log.error(`Card setup failed: ${(e as Error).name}`);
      return null;
    }
  }

  /** Lets a signed-in patient add or replace the card of a plan that is not paid yet. */
  async memberSetup(patientId: string) {
    const s = await this.prisma.subscription.findFirst({ where: { patientId, status: 'pending' }, orderBy: { createdAt: 'desc' } });
    if (!s || !this.enabled) throw conflict('NO_PAYMENT_DUE', 'There is no plan waiting for payment.');
    const clientSecret = await this.setupSecret(s.id);
    if (!clientSecret) throw conflict('PAYMENT_UNAVAILABLE', 'Payments are not available right now. Please try again.');
    return { clientSecret, dueOnApproval: (s.monthlyPriceCents * s.months) / 100 };
  }

  async cardSaved(intent: Stripe.SetupIntent) {
    const pm = typeof intent.payment_method === 'string' ? intent.payment_method : intent.payment_method?.id;
    const s = await this.prisma.subscription.findUnique({ where: { stripeSetupIntentId: intent.id }, include: { case: true } });
    if (intent.status !== 'succeeded' || !pm || !s) return;
    await this.prisma.subscription.update({ where: { id: s.id }, data: { stripePaymentMethodId: pm } });
    const released = await this.prisma.case.updateMany({ where: { id: s.caseId, mdiState: 'awaiting_payment_method' }, data: { mdiState: 'pending' } });
    if (released.count) await this.jobs.tryAdd('mdi.submit-case', { caseId: s.caseId });
    if (APPROVED.includes(s.case.status)) await this.jobs.tryAdd('payments.charge', { caseId: s.caseId });
  }

  /** Safe to repeat: one payment row per attempt, and Stripe's idempotency key is that row. */
  async charge(id: string) {
    const s = await this.prisma.subscription.findUnique({
      where: { caseId: id },
      include: { case: true, payments: { orderBy: { attempt: 'desc' }, take: 1 }, requests: { where: { type: 'cancel', status: 'requested' } }, patient: true },
    });
    if (!s || s.status !== 'pending' || !APPROVED.includes(s.case.status)) return;
    const ref = caseId(s.case.number);
    if (s.requests.length) {
      await this.settings.notifyStaff('operationsSupport', `Not charged: cancellation requested for ${ref}`, [`${ref} was approved, but the patient has asked to cancel. No payment was taken.`]);
      return;
    }
    if (!this.enabled || !s.stripePaymentMethodId) {
      await this.settings.notifyStaff('operationsSupport', `Payment needed for ${ref}`, [`${ref} was approved but has no saved card.`]);
      return;
    }
    const last = s.payments[0];
    if (last?.status === 'succeeded' || last?.status === 'refunded') return;
    if (last?.status === 'failed' && last.stripePaymentMethodId === s.stripePaymentMethodId) return; // wait for a new card
    let payment = last?.status === 'pending' ? last : undefined;
    if (!payment) {
      try {
        payment = await this.prisma.payment.create({
          data: { patientId: s.patientId, subscriptionId: s.id, amountCents: s.monthlyPriceCents * s.months, attempt: (last?.attempt ?? 0) + 1, stripePaymentMethodId: s.stripePaymentMethodId },
        });
      } catch (e) {
        if (isUniqueError(e)) return; // another worker is charging right now
        throw e;
      }
    }
    try {
      const intent = await this.stripe.api.paymentIntents.create(
        {
          amount: payment.amountCents, currency: payment.currency, customer: s.patient.stripeCustomerId!, payment_method: payment.stripePaymentMethodId,
          off_session: true, confirm: true, description: `ClinicsRx plan ${ref}`, metadata: { paymentId: payment.id },
        },
        { idempotencyKey: `payment_${payment.id}` },
      );
      await this.record(payment.id, intent);
    } catch (e) {
      if (e instanceof Stripe.errors.StripeCardError) return this.declined(payment.id, e.payment_intent?.id, e.code);
      throw e; // unknown outcome: the job runs again with the same idempotency key
    }
  }

  async record(paymentId: string, intent: Stripe.PaymentIntent) {
    if (intent.status === 'succeeded') return this.paid(paymentId, intent.id);
    if (['requires_payment_method', 'requires_action', 'canceled'].includes(intent.status)) return this.declined(paymentId, intent.id, intent.last_payment_error?.code ?? intent.status);
    await this.prisma.payment.update({ where: { id: paymentId }, data: { stripePaymentIntentId: intent.id } });
  }

  private async paid(paymentId: string, intentId: string) {
    const today = dateIn(new Date(), 'America/New_York');
    const done = await this.prisma.$transaction(async (tx) => {
      const r = await tx.payment.updateMany({ where: { id: paymentId, status: { in: ['pending', 'failed'] } }, data: { status: 'succeeded', stripePaymentIntentId: intentId, failureCode: null, paidAt: new Date() } });
      if (!r.count) return null; // already recorded
      const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { subscription: true, patient: { include: { user: true } } } });
      await tx.subscription.updateMany({
        where: { id: p.subscriptionId, status: 'pending' },
        data: { status: 'active', startedOn: new Date(today), renewsOn: new Date(addMonths(today, p.subscription.months)) },
      });
      await tx.patientTask.updateMany({ where: { caseId: p.subscription.caseId, key: 'payment', completedAt: null }, data: { completedAt: new Date() } });
      return p;
    });
    if (!done) return;
    await this.mail.queue({
      to: done.patient.user.email,
      subject: 'Your ClinicsRx payment receipt',
      lines: [`Hi ${done.patient.firstName},`, `We received your payment of $${(done.amountCents / 100).toFixed(2)}.`],
      link: { label: 'View your account', path: '/portal/account' },
    });
  }

  private async declined(paymentId: string, intentId: string | undefined, code: string | undefined) {
    const r = await this.prisma.payment.updateMany({ where: { id: paymentId, status: 'pending' }, data: { status: 'failed', stripePaymentIntentId: intentId, failureCode: code ?? 'unknown' } });
    if (!r.count) return;
    const p = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { subscription: { include: { case: true } }, patient: { include: { user: true } } } });
    await this.prisma.patientTask.upsert({
      where: { caseId_key: { caseId: p.subscription.caseId, key: 'payment' } },
      create: { caseId: p.subscription.caseId, key: 'payment', kind: 'upload', title: 'Update your card', description: 'Your payment did not go through. Add a new card to continue.', actionLabel: 'Update card', actionHref: '/portal/account' },
      update: { completedAt: null },
    });
    await this.mail.queue({
      to: p.patient.user.email,
      subject: 'Your ClinicsRx payment did not go through',
      lines: [`Hi ${p.patient.firstName},`, 'Please sign in and add a new card to continue.'],
      link: { label: 'Update your card', path: '/portal/account' },
    });
    const ref = caseId(p.subscription.case.number);
    await this.settings.notifyStaff('operationsSupport', `Payment failed for ${ref}`, [`The payment for ${ref} was declined. The patient was asked to update their card.`]);
  }

  async handleEvent(event: Stripe.Event): Promise<boolean> {
    switch (event.type) {
      case 'setup_intent.succeeded':
        await this.cardSaved(event.data.object);
        return true;
      case 'payment_intent.succeeded':
      case 'payment_intent.payment_failed': {
        const id = event.data.object.metadata.paymentId;
        if (!id || !(await this.prisma.payment.findUnique({ where: { id } }))) return false;
        // Events can arrive out of order, so use the current state.
        await this.record(id, await this.stripe.api.paymentIntents.retrieve(event.data.object.id));
        return true;
      }
      case 'charge.refunded': {
        const pi = event.data.object.payment_intent;
        if (!event.data.object.refunded || !pi) return false; // partial refunds stay visible in Stripe
        const r = await this.prisma.payment.updateMany({ where: { stripePaymentIntentId: typeof pi === 'string' ? pi : pi.id }, data: { status: 'refunded' } });
        return r.count > 0;
      }
      default:
        return false;
    }
  }

  /** Catches anything a lost webhook or job would have missed. */
  async reconcile() {
    if (!this.enabled) return;
    const waiting = await this.prisma.subscription.findMany({
      where: { stripeSetupIntentId: { not: null }, case: { mdiState: 'awaiting_payment_method', createdAt: { gt: new Date(Date.now() - 3 * 86_400_000) } } },
      take: 100,
    });
    for (const s of waiting) await this.cardSaved(await this.stripe.api.setupIntents.retrieve(s.stripeSetupIntentId!));
    const due = await this.prisma.subscription.findMany({
      where: { status: 'pending', stripePaymentMethodId: { not: null }, case: { status: { in: ['approved', 'processing', 'completed'] } }, payments: { none: { status: { in: ['failed', 'succeeded', 'refunded'] } } }, requests: { none: { type: 'cancel', status: 'requested' } } },
      take: 100,
    });
    for (const s of due) await this.jobs.tryAdd('payments.charge', { caseId: s.caseId });
  }
}
