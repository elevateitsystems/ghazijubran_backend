import { applyDecorators, Injectable, PipeTransform } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z, ZodTypeAny } from 'zod';
import { invalid } from './errors';

/** Validates with zod and reports problems under the frontend's own field names. */
@Injectable()
export class ZodPipe<S extends ZodTypeAny> implements PipeTransform {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const r = this.schema.safeParse(value ?? {});
    if (r.success) return r.data;
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) {
      const key = i.path.join('.') || '_';
      // zod's own wording is for developers; ours is written in the schemas.
      fields[key] ??= !i.message.startsWith('Invalid input') ? i.message : i.message.endsWith('received undefined') ? 'This field is required.' : 'Enter a valid value.';
    }
    throw invalid(fields);
  }
}

export const zod = <S extends ZodTypeAny>(schema: S) => new ZodPipe(schema);

/** Describes a request body in the OpenAPI file from the same zod schema. */
export const BodyDoc = (schema: ZodTypeAny) =>
  applyDecorators(
    ApiBody({ schema: z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input', unrepresentable: 'any' }) as object }),
  );

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const ZIP = /^\d{5}(-\d{4})?$/;

const noControl = (v: string) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
export const str = (max: number, required = 'This field is required.', min = 1) =>
  z.string().trim().min(min, required).max(max, `Use at most ${max} characters.`).refine(noControl, 'Remove unsupported characters.');
/** Single-line text; also keeps line breaks out of email headers. */
export const line = (max: number, required?: string, min = 1) =>
  str(max, required, min).refine((v) => !/[\r\n]/.test(v), 'Remove the line break.');
export const optional = <T extends ZodTypeAny>(s: T) =>
  z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : (v ?? undefined)), s.optional());
export const email = z.string().trim().toLowerCase().max(80, 'Use at most 80 characters.').regex(EMAIL, 'Enter a valid email address.');
export const digits = (n: number, message: string) => z.string().trim().regex(new RegExp(`^\\d{${n}}$`), message);
export const mustBeTrue = (message: string) => z.literal(true, { message });

export function isRealDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
export const dateOnly = z.string().refine(isRealDate, 'Enter a valid date.');

export const paging = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};
export const uuidParam = z.string().uuid();
