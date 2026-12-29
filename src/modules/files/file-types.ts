import { FilePurpose } from '@prisma/client';

const MB = 1024 * 1024;
const IMAGES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'];
const VIDEOS = ['video/mp4', 'video/quicktime', 'video/webm'];

export const RULES: Record<string, { purpose: FilePurpose; types: string[]; max: number; anonymous: boolean }> = {
  'intake-id': { purpose: 'intake_id', types: ['image/jpeg', 'image/png', 'application/pdf'], max: 10 * MB, anonymous: true },
  'intake-lab': { purpose: 'intake_lab', types: ['application/pdf', ...IMAGES], max: 10 * MB, anonymous: true },
  'document-request': { purpose: 'document_request', types: [...VIDEOS, ...IMAGES], max: 50 * MB, anonymous: false },
  'message-attachment': { purpose: 'message_attachment', types: ['application/pdf', ...IMAGES], max: 10 * MB, anonymous: false },
};
export const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
  'application/pdf': 'pdf', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
};

/** Finds the real type from the first bytes. The browser's claimed type is never trusted. */
export function sniff(b: Buffer): string | null {
  const ascii = (from: number, to: number) => b.toString('latin1', from, to);
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (['heic', 'heix', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    return /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash|3gp\d)$/.test(brand) ? 'video/mp4' : null;
  }
  if (b.readUInt32BE(0) === 0x1a45dfa3) return b.subarray(0, 64).includes('webm') ? 'video/webm' : null;
  return null;
}

export const cleanName = (name: string, ext: string) => {
  const base = name.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N} ._()-]/gu, '_').trim().slice(0, 80) || 'file';
  return `${base}.${ext}`;
};
export const displaySize = (n: number) => (n < 1000 ? `${n} B` : n < 1_000_000 ? `${Math.round(n / 1000)} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
