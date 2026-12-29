import { Body, Controller, Module, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { Access, RateLimit } from '../../common/access';
import { SettingsService } from '../../common/settings';
import { BodyDoc, email, line, mustBeTrue, str, zod } from '../../common/validation';
import { MailService } from '../../mail/mail';
import { PrismaService } from '../../prisma/prisma.service';

const schema = z.object({
  name: line(100, 'Enter your name.'),
  email,
  topic: z.enum(['general', 'treatments', 'account', 'shipping', 'partnership'], { message: 'Choose a topic.' }),
  message: str(5000, 'Write at least 10 characters.', 10),
  privacyConfirmed: mustBeTrue('Confirm that your message has no medical information.'),
  website: z.string().max(500).optional().describe('Hidden field for spam protection. Leave empty.'),
});

@ApiTags('Contact')
@Controller('contact-messages')
export class ContactController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly settings: SettingsService,
  ) {}

  @ApiOperation({ summary: 'CON-01 Send a contact message' })
  @BodyDoc(schema)
  @Access('public')
  @RateLimit(5, 3600)
  @Post()
  async create(@Body(zod(schema)) b: z.infer<typeof schema>) {
    if (b.website) return { id: randomUUID(), received: true }; // a bot filled in the hidden field
    const row = await this.prisma.contactMessage.create({ data: { name: b.name, email: b.email, topic: b.topic, message: b.message } });
    const { customerSupport } = await this.settings.get();
    await this.mail.queue({
      to: customerSupport,
      replyTo: b.email,
      subject: `Website contact: ${b.topic}`,
      lines: [`From: ${b.name} (${b.email})`, b.message],
    });
    return { id: row.id, received: true };
  }
}

@Module({ controllers: [ContactController] })
export class ContactModule {}
