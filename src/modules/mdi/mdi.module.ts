import { Controller, HttpCode, Module, OnModuleInit, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { createHmac } from 'crypto';
import { Request } from 'express';
import { safeEqual, sha256 } from '../../common/crypto';
import { Access } from '../../common/access';
import { ApiError, notFound } from '../../common/errors';
import { env } from '../../config/env';
import { PaymentsModule } from '../payments/payments.module';
import { WebhookInbox } from '../payments/webhook-inbox';
import { MdiClient } from './mdi.client';
import { MdiService } from './mdi.service';

@ApiTags('Care platform')
@Controller('webhooks/mdi')
export class MdiController implements OnModuleInit {
  constructor(
    private readonly mdi: MdiService,
    private readonly inbox: WebhookInbox,
  ) {}

  onModuleInit() {
    this.inbox.register('mdi', (p) => this.mdi.handleEvent(p));
  }

  @ApiOperation({ summary: 'MD Integrations webhook' })
  @Access('webhook')
  @HttpCode(200)
  @Post()
  async receive(@Req() req: RawBodyRequest<Request>) {
    if (!env().MDI_ENABLED) throw notFound();
    const sent = req.headers[env().MDI_WEBHOOK_SIGNATURE_HEADER.toLowerCase()];
    const raw = req.rawBody;
    const expected = raw && createHmac('sha256', env().MDI_WEBHOOK_SECRET).update(raw).digest('hex');
    if (!raw || !expected || typeof sent !== 'string' || !safeEqual(sent.trim().toLowerCase(), expected)) throw new ApiError(401, 'INVALID_SIGNATURE', 'The signature is not valid.');
    const type = (req.body as { event_type?: unknown })?.event_type;
    // MDI gives no event number, so an identical body counts as the same event.
    return this.inbox.receive('mdi', sha256(raw), typeof type === 'string' ? type : 'unknown', raw.toString('utf8'));
  }
}

@Module({ imports: [PaymentsModule], controllers: [MdiController], providers: [MdiService, MdiClient], exports: [MdiService] })
export class MdiModule {}
