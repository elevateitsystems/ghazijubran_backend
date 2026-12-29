import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Global, Injectable, Module } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { Socket } from 'net';
import { dirname, join, resolve, sep } from 'path';
import { keyedHash, safeEqual } from '../common/crypto';
import { env } from '../config/env';

export const LINK_SECONDS = 300;

const disposition = (name: string, inline: boolean) =>
  `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

/** Private files. Nothing here is ever publicly readable; links expire in 5 minutes. */
@Injectable()
export class StorageService {
  private s3?: S3Client;

  private client() {
    const e = env();
    return (this.s3 ??= new S3Client({
      region: e.AWS_REGION,
      endpoint: e.AWS_S3_ENDPOINT || undefined,
      forcePathStyle: e.AWS_S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: e.AWS_ACCESS_KEY_ID, secretAccessKey: e.AWS_SECRET_ACCESS_KEY },
    }));
  }
  private local() {
    return env().STORAGE_DRIVER === 'local';
  }
  private path(key: string) {
    const root = resolve(env().LOCAL_STORAGE_DIR);
    const p = resolve(join(root, key));
    if (!p.startsWith(root + sep)) throw new Error('Invalid storage key');
    return p;
  }

  async put(key: string, body: Buffer, mimeType: string) {
    if (this.local()) {
      const p = this.path(key);
      await mkdir(dirname(p), { recursive: true, mode: 0o700 });
      await writeFile(p, body, { mode: 0o600 });
      return;
    }
    await this.client().send(
      new PutObjectCommand({
        Bucket: env().PRIVATE_S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: mimeType,
        ServerSideEncryption: env().S3_SERVER_SIDE_ENCRYPTION || undefined,
      }),
    );
  }

  async get(key: string): Promise<Buffer> {
    if (this.local()) return readFile(this.path(key));
    const r = await this.client().send(new GetObjectCommand({ Bucket: env().PRIVATE_S3_BUCKET, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }

  async delete(key: string) {
    if (this.local()) return rm(this.path(key), { force: true });
    await this.client().send(new DeleteObjectCommand({ Bucket: env().PRIVATE_S3_BUCKET, Key: key }));
  }

  async link(file: { id: string; storageKey: string; name: string; mimeType: string }, inline: boolean) {
    if (this.local()) {
      const exp = Math.floor(Date.now() / 1000) + LINK_SECONDS;
      const mode = inline ? 'i' : 'a';
      const base = env().API_PUBLIC_URL || `http://localhost:${env().PORT}`;
      return `${base}/api/v1/files/${file.id}/content?mode=${mode}&exp=${exp}&sig=${this.sign(file.id, mode, exp)}`;
    }
    return getSignedUrl(
      this.client(),
      new GetObjectCommand({
        Bucket: env().PRIVATE_S3_BUCKET,
        Key: file.storageKey,
        ResponseContentDisposition: disposition(file.name, inline),
        ResponseContentType: file.mimeType,
        ResponseCacheControl: 'private, no-store',
      }),
      { expiresIn: LINK_SECONDS },
    );
  }

  private sign(id: string, mode: string, exp: number) {
    return keyedHash('file-link', `${id}:${mode}:${exp}`);
  }
  /** Checks a link made by the local driver. */
  verify(id: string, mode: string, exp: number, sig: string) {
    return this.local() && exp > Date.now() / 1000 && safeEqual(sig, this.sign(id, mode, exp));
  }
  headerFor(name: string, inline: boolean) {
    return disposition(name, inline);
  }
}

/** Malware scan through ClamAV's network protocol. */
@Injectable()
export class ScannerService {
  scan(body: Buffer): Promise<boolean> {
    const { CLAMAV_HOST: host, CLAMAV_PORT: port } = env();
    // Startup requires a scanner outside development.
    if (!host) return Promise.resolve(true);
    return new Promise((ok, no) => {
      const s = new Socket();
      let reply = '';
      s.setTimeout(60_000, () => s.destroy(new Error('Scan timed out')));
      s.on('error', no);
      s.on('data', (d) => (reply += d.toString()));
      s.on('close', () => {
        if (/\bOK\0?\s*$/.test(reply)) ok(true);
        else if (/FOUND/.test(reply)) ok(false);
        else no(new Error('Scan gave no answer'));
      });
      s.connect(port, host, () => {
        s.write('zINSTREAM\0');
        for (let i = 0; i < body.length; i += 65_536) {
          const part = body.subarray(i, i + 65_536);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.length);
          s.write(size);
          s.write(part);
        }
        s.write(Buffer.alloc(4));
      });
    });
  }
}

@Global()
@Module({ providers: [StorageService, ScannerService], exports: [StorageService, ScannerService] })
export class StorageModule {}
