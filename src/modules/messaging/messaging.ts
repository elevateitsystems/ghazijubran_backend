import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Access, Auth, CurrentActor, PatientId, RateLimit } from '../../common/access';
import { Actor, AuditService } from '../../common/audit';
import { decrypt, encrypt } from '../../common/crypto';
import { ApiError, conflict, notFound } from '../../common/errors';
import { Paged } from '../../common/http';
import { AuthContext } from '../../common/session';
import { SettingsService } from '../../common/settings';
import { BodyDoc, paging, uuidParam, zod } from '../../common/validation';
import { JobsService } from '../../jobs/jobs';
import { MailService } from '../../mail/mail';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { LINK_SECONDS, StorageService } from '../../storage/storage';
import { displaySize } from '../files/file-types';
import { FilesModule, FilesService } from '../files/files';

const DELETE_MINUTES = 15;
const content = {
  body: z.string().trim().max(2000, 'Use at most 2000 characters.').default(''),
  fileIds: z.array(z.string().uuid()).max(3, 'Attach at most 3 files.').default([]),
};
type Content = { body: string; fileIds: string[] };
const hasContent = (b: Content) => !!b.body || b.fileIds.length > 0;
const EMPTY = { message: 'Write a message or attach a file.', path: ['body'] };
const sendSchema = z.object(content).refine(hasContent, EMPTY);
const startSchema = z.object({ inbox: z.literal('support', { message: 'You can only start a conversation with support.' }), ...content }).refine(hasContent, EMPTY);
const replySchema = z.object({ body: z.string().trim().min(1, 'Write a reply.').max(2000, 'Use at most 2000 characters.') });
const pageQuery = z.object(paging);

const messageInclude = { attachments: { include: { file: true } } } satisfies Prisma.MessageInclude;
const threadInclude = { messages: { where: { deletedAt: null }, orderBy: { sentAt: 'asc' }, include: messageInclude } } satisfies Prisma.MessageThreadInclude;
type Msg = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;
type Thread = Prisma.MessageThreadGetPayload<{ include: typeof threadInclude }>;

const showMessage = (m: Msg, otherSideReadAt?: Date | null) => ({
  id: m.id, author: m.author, authorName: m.authorName, body: decrypt(m.bodyEnc), sentAt: m.sentAt,
  ...(m.author === 'patient' && { receipt: m.readAt || (otherSideReadAt && otherSideReadAt >= m.sentAt) ? 'read' : 'sent' }),
  ...(m.delivery === 'failed' && { failed: true }),
  ...(m.attachments.length && { attachments: m.attachments.map(({ file: f }) => ({ id: f.id, name: f.name, size: displaySize(f.sizeBytes), kind: f.mimeType === 'application/pdf' ? 'pdf' : 'image' })) }),
});
const unread = (t: Thread) => t.messages.filter((m) => m.author !== 'patient' && (!t.patientLastReadAt || m.sentAt > t.patientLastReadAt)).length;
const showThread = (t: Thread) => ({ id: t.id, inbox: t.inbox, subject: t.subject, unread: unread(t), archived: t.archived, messages: t.messages.map((m) => showMessage(m, t.staffLastReadAt)) });

@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
  ) {}

  async threads(patientId: string) {
    return (await this.prisma.messageThread.findMany({ where: { patientId }, orderBy: { lastMessageAt: 'desc' }, include: threadInclude })).map(showThread);
  }
  async unreadCount(patientId: string) {
    const all = await this.prisma.messageThread.findMany({ where: { patientId, archived: false }, include: threadInclude });
    return { count: all.reduce((n, t) => n + unread(t), 0) };
  }

  private async write(tx: Tx, threadId: string, a: AuthContext, b: Content, toClinician: boolean) {
    const files = await this.files.claim(tx, b.fileIds, 'message_attachment', { patientId: a.patientId }, a.patientId!, 'fileIds');
    const m = await tx.message.create({
      data: {
        threadId, author: 'patient', authorUserId: a.userId, authorName: `${a.firstName} ${a.lastName}`, bodyEnc: encrypt(b.body),
        delivery: toClinician ? 'pending' : 'local', attachments: { create: files.map((f) => ({ fileId: f.id })) },
      },
      include: messageInclude,
    });
    // Writing in a thread means its earlier messages were seen.
    await tx.messageThread.update({ where: { id: threadId }, data: { lastMessageAt: m.sentAt, patientLastReadAt: m.sentAt } });
    return m;
  }
  private async tellSupport() {
    if ((await this.settings.get()).emailSupportOnInternal)
      await this.settings.notifyStaff('customerSupport', 'New patient message', ['A patient sent a message to support.'], '/admin/messages');
  }

  async start(a: AuthContext, b: Content) {
    const id = await this.prisma.$transaction(async (tx) => {
      // The subject is a neutral title: the message itself stays encrypted.
      const t = await tx.messageThread.create({ data: { patientId: a.patientId!, inbox: 'support', subject: 'Support request' } });
      await this.write(tx, t.id, a, b, false);
      return t.id;
    });
    await this.tellSupport();
    return showThread(await this.prisma.messageThread.findUniqueOrThrow({ where: { id }, include: threadInclude }));
  }

  async send(a: AuthContext, id: string, b: Content) {
    const t = await this.prisma.messageThread.findFirst({ where: { id, patientId: a.patientId } });
    if (!t) throw notFound();
    if (t.archived) throw conflict('THREAD_ARCHIVED', 'This conversation is closed.');
    const m = await this.prisma.$transaction((tx) => this.write(tx, id, a, b, t.inbox === 'clinician'));
    if (t.inbox === 'clinician') await this.jobs.tryAdd('mdi.send-message', { messageId: m.id });
    else await this.tellSupport();
    return showMessage(m);
  }

  async read(patientId: string, id: string) {
    const r = await this.prisma.messageThread.updateMany({ where: { id, patientId }, data: { patientLastReadAt: new Date() } });
    if (!r.count) throw notFound();
  }

  async remove(a: AuthContext, id: string) {
    const m = await this.prisma.message.findFirst({ where: { id, deletedAt: null, thread: { patientId: a.patientId } }, include: { thread: true } });
    if (!m) throw notFound();
    if (m.author !== 'patient') throw new ApiError(403, 'NOT_YOUR_MESSAGE', 'You can only delete your own messages.');
    if (m.sentAt.getTime() < Date.now() - DELETE_MINUTES * 60_000) throw conflict('DELETE_WINDOW_EXPIRED', `Messages can be deleted for ${DELETE_MINUTES} minutes after sending.`);
    if (m.thread.inbox === 'clinician' && m.delivery === 'sent') throw conflict('ALREADY_DELIVERED', 'Your clinician already received this message.');
    // Hidden, not erased: it may be part of the medical record.
    await this.prisma.message.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  async attachment(patientId: string, fileId: string, actor: Actor) {
    const f = await this.prisma.fileObject.findFirst({ where: { id: fileId, scanStatus: 'clean', attachments: { some: { message: { deletedAt: null, thread: { patientId } } } } } });
    if (!f) throw notFound();
    await this.audit.log(actor, 'download', 'file', f.id);
    return { url: await this.storage.link(f, true), expiresInSeconds: LINK_SECONDS };
  }

  // ── Staff: support conversations only. Clinician conversations are never shown here. ──

  async conversations(q: { page: number; pageSize: number }, actor: Actor) {
    const where = { inbox: 'support' as const };
    const [rows, total] = await Promise.all([
      this.prisma.messageThread.findMany({ where, orderBy: { lastMessageAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { ...threadInclude, patient: true } }),
      this.prisma.messageThread.count({ where }),
    ]);
    await this.audit.log(actor, 'read', 'support-conversation', rows.map((r) => r.id));
    const data = rows.map((t) => {
      const isUnread = t.messages.some((m) => m.author === 'patient' && (!t.staffLastReadAt || m.sentAt > t.staffLastReadAt));
      return { id: t.id, patientId: t.patientId, patientName: `${t.patient.firstName} ${t.patient.lastName}`, subject: t.subject, updatedLabel: isUnread ? 'Unread' : ago(t.lastMessageAt), updatedAt: t.lastMessageAt, unread: isUnread, archived: t.archived, messages: t.messages.map((m) => showMessage(m, t.staffLastReadAt)) };
    });
    return new Paged(data, { ...q, total });
  }

  async reply(a: AuthContext, id: string, body: string, actor: Actor) {
    const t = await this.prisma.messageThread.findFirst({ where: { id, inbox: 'support' }, include: { patient: { include: { user: true } } } });
    if (!t) throw notFound();
    if (t.archived) throw conflict('THREAD_ARCHIVED', 'This conversation is closed.');
    const m = await this.prisma.$transaction(async (tx) => {
      const made = await tx.message.create({ data: { threadId: id, author: 'support', authorUserId: a.userId, authorName: 'ClinicsRx Support', bodyEnc: encrypt(body) }, include: messageInclude });
      await tx.messageThread.update({ where: { id }, data: { lastMessageAt: made.sentAt, staffLastReadAt: made.sentAt } });
      return made;
    });
    await this.audit.log(actor, 'reply', 'support-conversation', id);
    if ((await this.settings.get()).emailPatientOnMessage && t.patient.emailOptIn)
      await this.mail.queue({ to: t.patient.user.email, subject: 'You have a new message in ClinicsRx', lines: [`Hi ${t.patient.firstName},`, 'Our support team replied to you. Sign in to read it.'], link: { label: 'Read your message', path: '/portal/messages' } });
    return showMessage(m);
  }

  async staffRead(id: string) {
    const r = await this.prisma.messageThread.updateMany({ where: { id, inbox: 'support' }, data: { staffLastReadAt: new Date() } });
    if (!r.count) throw notFound();
  }
}

function ago(d: Date) {
  const m = Math.floor((Date.now() - d.getTime()) / 60_000);
  return m < 1 ? 'Just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}

@ApiTags('Messaging')
@Access('member')
@Controller('me')
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @ApiOperation({ summary: 'MSG-01 Threads' })
  @Get('threads')
  threads(@PatientId() p: string) {
    return this.messaging.threads(p);
  }
  @ApiOperation({ summary: 'MSG-02 Start a support conversation' })
  @BodyDoc(startSchema)
  @RateLimit(20, 3600)
  @Post('threads')
  start(@Auth() a: AuthContext, @Body(zod(startSchema)) b: z.output<typeof startSchema>) {
    return this.messaging.start(a, b);
  }
  @ApiOperation({ summary: 'MSG-03 Send a message' })
  @BodyDoc(sendSchema)
  @RateLimit(60, 3600)
  @Post('threads/:id/messages')
  send(@Auth() a: AuthContext, @Param('id', zod(uuidParam)) id: string, @Body(zod(sendSchema)) b: z.output<typeof sendSchema>) {
    return this.messaging.send(a, id, b);
  }
  @ApiOperation({ summary: 'MSG-04 Mark a thread read' })
  @HttpCode(204)
  @Post('threads/:id/read')
  read(@PatientId() p: string, @Param('id', zod(uuidParam)) id: string) {
    return this.messaging.read(p, id);
  }
  @ApiOperation({ summary: 'MSG-05 Unread count' })
  @Get('unread-count')
  unread(@PatientId() p: string) {
    return this.messaging.unreadCount(p);
  }
  @ApiOperation({ summary: 'MSG-06 Delete a message' })
  @HttpCode(204)
  @Delete('messages/:id')
  remove(@Auth() a: AuthContext, @Param('id', zod(uuidParam)) id: string) {
    return this.messaging.remove(a, id);
  }
  @ApiOperation({ summary: 'Open a message attachment' })
  @Get('attachments/:id/download')
  attachment(@PatientId() p: string, @Param('id', zod(uuidParam)) id: string, @CurrentActor() actor: Actor) {
    return this.messaging.attachment(p, id, actor);
  }
}

@ApiTags('Admin')
@Access('admin')
@Controller('admin/support/conversations')
export class SupportController {
  constructor(private readonly messaging: MessagingService) {}

  @ApiOperation({ summary: 'ADM-05 Support conversations' })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @Get()
  list(@Query(zod(pageQuery)) q: z.output<typeof pageQuery>, @CurrentActor() actor: Actor) {
    return this.messaging.conversations(q, actor);
  }
  @ApiOperation({ summary: 'ADM-06 Reply to a patient' })
  @BodyDoc(replySchema)
  @Post(':id/messages')
  reply(@Auth() a: AuthContext, @Param('id', zod(uuidParam)) id: string, @Body(zod(replySchema)) b: z.output<typeof replySchema>, @CurrentActor() actor: Actor) {
    return this.messaging.reply(a, id, b.body, actor);
  }
  @ApiOperation({ summary: 'ADM-07 Mark a conversation read' })
  @HttpCode(204)
  @Post(':id/read')
  read(@Param('id', zod(uuidParam)) id: string) {
    return this.messaging.staffRead(id);
  }
}

@Module({ imports: [FilesModule], controllers: [MessagingController, SupportController], providers: [MessagingService] })
export class MessagingModule {}
