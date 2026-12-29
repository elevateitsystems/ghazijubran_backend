import { Controller, Headers, HttpCode, Module, OnModuleInit, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import Stripe from 'stripe';
import { Access, PatientId, RateLimit } from '../../common/access';
import { ApiError, notFound } from '../../common/errors';
import { env } from '../../config/env';
import { PaymentsService, StripeClient } from './payments.service';
import { WebhookInbox } from './webhook-inbox';

@ApiTags('Payments')
@Controller()
export class PaymentsController implements OnModuleInit {
  constructor(
    private readonly payments: PaymentsService,
    private readonly stripe: StripeClient,
    private readonly inbox: WebhookInbox,
  ) {}

  onModuleInit() {
    this.inbox.register('stripe', (p) => this.payments.handleEvent(JSON.parse(p) as Stripe.Event));
  }

  @ApiOperation({ summary: 'Add or replace the card for a plan awaiting payment', description: 'Confirm the returned clientSecret with Stripe Elements.' })
  @Access('member')
  @RateLimit(10, 3600)
  @HttpCode(200)
  @Post('me/payment-method/setup')
  setup(@PatientId() patientId: string) {
    return this.payments.memberSetup(patientId);
  }

  @ApiOperation({ summary: 'Stripe webhook' })
  @Access('webhook')
  @HttpCode(200)
  @Post('webhooks/stripe')
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    if (!env().STRIPE_ENABLED) throw notFound();
    let event: Stripe.Event;
    try {
      event = this.stripe.api.webhooks.constructEvent(req.rawBody!, signature!, env().STRIPE_WEBHOOK_SECRET);
    } catch {
      throw new ApiError(400, 'INVALID_SIGNATURE', 'The signature is not valid.');
    }
    return this.inbox.receive('stripe', event.id, event.type, req.rawBody!.toString('utf8'));
  }
}

@Module({ controllers: [PaymentsController], providers: [PaymentsService, StripeClient, WebhookInbox], exports: [PaymentsService, WebhookInbox] })
export class PaymentsModule {}
