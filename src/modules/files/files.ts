import { Controller, Get, Injectable, Module, OnModuleInit, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FileObject, FilePurpose } from '@prisma/client';
import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { Access, Auth, RateLimit } from '../../common/access';
import { randomToken, sha256 } from '../../common/crypto';
import { ApiError, forbidden, invalid, notFound } from '../../common/errors';
import { AuthContext, cookieName } from '../../common/session';
import { uuidParam, zod } from '../../common/validation';
import { isLive } from '../../config/env';
import { JobsService } from '../../jobs/jobs';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { ScannerService, StorageService } from '../../storage/storage';
import { cleanName, EXTENSIONS, RULES, sniff } from './file-types';

const UPLOAD_COOKIE = 'crx_upload';
const UNUSED_HOURS = 24;
const contentQuery = z.object({ mode: z.enum(['i', 'a']), exp: z.coerce.number().int(), sig: z.string().max(128) });

export interface FileOwner {
  patientId?: string;
  uploadTokenHash?: string;
}

@Injectable()
export class FilesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly scanner: ScannerService,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit() {
    this.jobs.every('files.cleanup', 3_600_000, () => this.cleanup());
  }

  owner(req: Request, auth?: AuthContext): FileOwner {
    const t = (req.cookies as Record<string, unknown> | undefined)?.[cookieName(UPLOAD_COOKIE)];
    return { patientId: auth?.patientId, uploadTokenHash: typeof t === 'string' ? sha256(t) : undefined };
  }

  async save(body: Buffer, originalName: string, purposeName: string, owner: FileOwner) {
    const rule = Object.hasOwn(RULES, purposeName) ? RULES[purposeName] : undefined;
    if (!rule) throw invalid({ purpose: 'Unknown purpose.' });
    if (!rule.anonymous && !owner.patientId) throw forbidden();
    if (body.length > rule.max) throw new ApiError(413, 'FILE_TOO_LARGE', `The file must be ${rule.max / 1024 / 1024} MB or smaller.`);
    const mimeType = sniff(body);
    if (!mimeType || !rule.types.includes(mimeType)) throw new ApiError(415, 'UNSUPPORTED_TYPE', 'This type of file is not accepted here.');
    if (!(await this.scanner.scan(body))) throw new ApiError(422, 'FILE_REJECTED', 'This file did not pass the safety check.');
    return this.store(body, cleanName(originalName, EXTENSIONS[mimeType]), mimeType, rule.purpose, owner);
  }

  private async store(body: Buffer, name: string, mimeType: string, purpose: FilePurpose, owner: FileOwner) {
    const id = randomUUID();
    const storageKey = `files/${id}`;
    // Row first: if storage fails, the cleanup job still knows about the key.
    await this.prisma.fileObject.create({
      data: {
        id, purpose, name, mimeType, storageKey, sizeBytes: body.length,
        patientId: owner.patientId,
        uploadTokenHash: owner.patientId ? undefined : owner.uploadTokenHash,
        expiresAt: new Date(Date.now() + UNUSED_HOURS * 3_600_000),
      },
    });
    await this.storage.put(storageKey, body, mimeType);
    return this.prisma.fileObject.update({ where: { id }, data: { scanStatus: 'clean' } });
  }

  /** Attaches uploads to something, once. Fails if any is missing, used or someone else's. */
  async claim(tx: Tx, ids: string[], purpose: FilePurpose, owner: FileOwner, patientId: string, field: string): Promise<FileObject[]> {
    if (!ids.length) return [];
    const mine = [
      ...(owner.patientId ? [{ patientId: owner.patientId }] : []),
      ...(owner.uploadTokenHash ? [{ patientId: null, uploadTokenHash: owner.uploadTokenHash }] : []),
    ];
    const r = mine.length
      ? await tx.fileObject.updateMany({
          where: { id: { in: ids }, purpose, scanStatus: 'clean', usedAt: null, OR: mine },
          data: { patientId, usedAt: new Date(), expiresAt: null, uploadTokenHash: null },
        })
      : { count: 0 };
    if (r.count !== new Set(ids).size || ids.length !== r.count) throw invalid({ [field]: 'Upload the file again.' });
    return tx.fileObject.findMany({ where: { id: { in: ids } } });
  }

  async cleanup() {
    const old = await this.prisma.fileObject.findMany({ where: { usedAt: null, expiresAt: { lt: new Date() } }, take: 500 });
    for (const f of old) {
      const gone = await this.prisma.fileObject.deleteMany({ where: { id: f.id, usedAt: null } });
      if (gone.count) await this.storage.delete(f.storageKey);
    }
  }
}

@ApiTags('Files')
@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
  ) {}

  @ApiOperation({ summary: 'FILE-01 Upload a file' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file', 'purpose'], properties: { file: { type: 'string', format: 'binary' }, purpose: { type: 'string', enum: Object.keys(RULES) } } } })
  @Access('public')
  @RateLimit(30, 3600)
  @Post()
  async upload(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Auth() auth?: AuthContext) {
    // The size limit applies while reading, before anything large is held in memory.
    const read = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: (auth?.patientId ? 50 : 10) * 1024 * 1024, files: 1, fields: 5, fieldSize: 200 },
    }).single('file');
    await new Promise<void>((ok, no) => read(req as never, res as never, (e: unknown) => (e ? no(e) : ok())));
    if (!req.file) throw invalid({ file: 'Choose a file.' });
    const owner = this.files.owner(req, auth);
    if (!owner.patientId && !owner.uploadTokenHash) {
      const token = randomToken();
      owner.uploadTokenHash = sha256(token);
      res.cookie(cookieName(UPLOAD_COOKIE), token, { httpOnly: true, secure: isLive(), sameSite: 'lax', path: '/', maxAge: UNUSED_HOURS * 3_600_000 });
    }
    const f = await this.files.save(req.file.buffer, req.file.originalname, String((req.body as { purpose?: unknown }).purpose ?? ''), owner);
    return { id: f.id, name: f.name, sizeBytes: f.sizeBytes, mimeType: f.mimeType, scanStatus: f.scanStatus };
  }

  /** Development only: serves signed links made by the local storage driver. */
  @ApiExcludeEndpoint()
  @Access('public')
  @Get(':id/content')
  async content(@Param('id', zod(uuidParam)) id: string, @Query(zod(contentQuery)) q: z.infer<typeof contentQuery>, @Res() res: Response) {
    if (!this.storage.verify(id, q.mode, q.exp, q.sig)) throw notFound();
    const f = await this.prisma.fileObject.findUnique({ where: { id } });
    if (!f || f.scanStatus !== 'clean') throw notFound();
    const body = await this.storage.get(f.storageKey);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Disposition', this.storage.headerFor(f.name, q.mode === 'i'));
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(body);
  }
}

@Module({ controllers: [FilesController], providers: [FilesService], exports: [FilesService] })
export class FilesModule {}
