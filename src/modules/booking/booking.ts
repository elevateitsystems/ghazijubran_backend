import { Body, Controller, Get, Injectable, Module, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Access, RateLimit } from '../../common/access';
import { encrypt } from '../../common/crypto';
import { conflict, invalid } from '../../common/errors';
import { SettingsService } from '../../common/settings';
import { addDays, dateIn, isTimeZone, zoned } from '../../common/time';
import { BodyDoc, dateOnly, email, line, mustBeTrue, optional, str, zod } from '../../common/validation';
import { env } from '../../config/env';
import { MailService } from '../../mail/mail';
import { isUniqueError, PrismaService } from '../../prisma/prisma.service';

const TOPICS = [
  { id: 'getting-started', label: 'Getting started', description: 'How the online intake and provider review work' },
  { id: 'treatment-options', label: 'Treatment options', description: 'Which categories and treatments might fit your goals' },
  { id: 'pricing', label: 'Plans & pricing', description: "Plan lengths, billing and what's included" },
  { id: 'existing-patient', label: 'Existing patient support', description: 'Account, orders, shipping or billing questions' },
];
const STEP = 30;
const DURATION = 15;
const WINDOW_DAYS = 45;

const timeZone = z.string().max(64).refine(isTimeZone, 'Unknown time zone.');
const availabilityQuery = z.object({ date: dateOnly, timeZone });
const bookingSchema = z
  .object({
    topicId: z.string().refine((v) => TOPICS.some((t) => t.id === v), 'Choose a topic.'),
    slotStart: z.string().datetime({ message: 'Choose a time.' }),
    timeZone,
    contactMethod: z.enum(['video', 'phone'], { message: 'Choose video or phone.' }),
    firstName: line(50, 'Enter your first name.'),
    lastName: line(50, 'Enter your last name.'),
    email,
    phone: optional(line(30)),
    state: optional(z.string().regex(/^[A-Z]{2}$/, 'Choose a state.')),
    notes: optional(str(1000)),
    consent: mustBeTrue('Please confirm to continue.'),
  })
  .superRefine((b, ctx) => {
    if (b.contactMethod === 'phone' && (b.phone ?? '').replace(/\D/g, '').length < 10)
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a phone number with at least 10 digits.' });
  });

@Injectable()
export class BookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly settings: SettingsService,
  ) {}

  /** Business-hours slots that fall on this date for the visitor. */
  slots(date: string, tz: string, now = new Date()): Date[] {
    const { BOOKING_TIME_ZONE: biz, BOOKING_START_HOUR: from, BOOKING_END_HOUR: to } = env();
    const today = dateIn(now, biz);
    const out: Date[] = [];
    for (const day of [addDays(date, -1), date, addDays(date, 1)]) {
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      if (weekday === 0 || weekday === 6 || day <= today || day > addDays(today, WINDOW_DAYS)) continue;
      for (let m = from * 60; m < to * 60; m += STEP) {
        const at = zoned(day, m, biz);
        if (dateIn(at, tz) === date) out.push(at);
      }
    }
    return out;
  }

  async availability(q: z.infer<typeof availabilityQuery>) {
    const today = dateIn(new Date(), q.timeZone);
    if (q.date < today || q.date > addDays(today, WINDOW_DAYS + 1)) throw invalid({ date: `Choose a date in the next ${WINDOW_DAYS} days.` });
    const slots = this.slots(q.date, q.timeZone);
    const taken = await this.prisma.booking.findMany({ where: { status: 'confirmed', slotStart: { in: slots } }, select: { slotStart: true } });
    const busy = new Set(taken.map((t) => t.slotStart.getTime()));
    return slots.map((s) => ({ start: s, available: !busy.has(s.getTime()) }));
  }

  async create(b: z.infer<typeof bookingSchema>) {
    const start = new Date(b.slotStart);
    if (!this.slots(dateIn(start, b.timeZone), b.timeZone).some((s) => s.getTime() === start.getTime()))
      throw invalid({ slotStart: 'That time is not available.' });
    if (b.state && !(await this.prisma.state.findUnique({ where: { code: b.state } }))) throw invalid({ state: 'Choose a state.' });
    let row;
    try {
      row = await this.prisma.booking.create({
        data: {
          topicId: b.topicId, slotStart: start, timeZone: b.timeZone, contactMethod: b.contactMethod,
          firstName: b.firstName, lastName: b.lastName, email: b.email, phone: b.phone, stateCode: b.state,
          notesEnc: b.notes && encrypt(b.notes), consentAt: new Date(),
        },
      });
    } catch (e) {
      if (isUniqueError(e)) throw conflict('SLOT_TAKEN', 'That time was just taken. Please choose another.');
      throw e;
    }
    const when = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: b.timeZone }).format(start);
    const topic = TOPICS.find((t) => t.id === b.topicId)!.label;
    const ics = this.ics(row.id, start);
    await this.mail.queue({
      to: b.email,
      subject: 'Your ClinicsRx call is confirmed',
      lines: [`Hi ${b.firstName},`, `Your free ${DURATION}-minute ${b.contactMethod} call is booked for ${when} (${b.timeZone.replace(/_/g, ' ')}).`, b.contactMethod === 'phone' ? 'We will call the number you gave us.' : 'We will email your video link before the call.', 'To change or cancel, reply to this email.'],
      replyTo: (await this.settings.get()).customerSupport,
      ics,
    });
    await this.mail.queue({
      to: (await this.settings.get()).customerSupport,
      replyTo: b.email,
      subject: `Call booked: ${topic}`,
      lines: [`${b.firstName} ${b.lastName} (${b.email})${b.phone ? `, ${b.phone}` : ''}`, `${when} (${b.timeZone}), by ${b.contactMethod}.`],
      ics,
    });
    return { id: row.id, status: row.status, slotStart: row.slotStart, durationMinutes: DURATION, meetingUrl: null };
  }

  private ics(id: string, start: Date) {
    const f = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ClinicsRx//Booking//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT', `UID:${id}@clinicsrx`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(start)}`, `DTEND:${f(new Date(start.getTime() + DURATION * 60_000))}`, 'SUMMARY:ClinicsRx call', `ORGANIZER;CN=ClinicsRx:mailto:${env().MAIL_FROM_ADDRESS || 'support@clinicsrx.com'}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }
}

@ApiTags('Booking')
@Access('public')
@Controller()
export class BookingController {
  constructor(private readonly booking: BookingService) {}

  @ApiOperation({ summary: 'BKG-01 Call topics' })
  @Get('booking/topics')
  topics() {
    return TOPICS;
  }
  @ApiOperation({ summary: 'BKG-02 Available slots' })
  @ApiQuery({ name: 'date', example: '2027-01-04' })
  @ApiQuery({ name: 'timeZone', example: 'America/New_York' })
  @Get('booking/availability')
  availability(@Query(zod(availabilityQuery)) q: z.infer<typeof availabilityQuery>) {
    return this.booking.availability(q);
  }
  @ApiOperation({ summary: 'BKG-03 Create a booking' })
  @BodyDoc(bookingSchema)
  @RateLimit(5, 3600)
  @Post('bookings')
  create(@Body(zod(bookingSchema)) b: z.infer<typeof bookingSchema>) {
    return this.booking.create(b);
  }
}

@Module({ controllers: [BookingController], providers: [BookingService] })
export class BookingModule {}
