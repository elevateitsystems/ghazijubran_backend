import { Injectable } from '@nestjs/common';
import { env } from '../../config/env';

/** Carries a status only. MDI error bodies can repeat patient data, so they are never kept or logged. */
export class MdiError extends Error {
  readonly name = 'MdiError';
  constructor(
    readonly status: number | null, // null: no answer, so the outcome is unknown
    readonly path: string,
    readonly fields: string[] = [],
  ) {
    super(`MDI ${status ?? 'no answer'} ${path}${fields.length ? ` (${fields.join(', ')})` : ''}`);
  }
  /** The request itself is wrong; sending it again will not help. */
  get permanent() {
    return this.status !== null && this.status >= 400 && this.status < 500 && ![401, 408, 429].includes(this.status);
  }
}

type Json = Record<string, any>;
const id = encodeURIComponent;

/** MD Integrations partner API. Paths and fields follow docs.mdintegrations.com. */
@Injectable()
export class MdiClient {
  private token?: { value: string; expires: number };

  private async login(): Promise<string> {
    if (this.token && this.token.expires > Date.now()) return this.token.value;
    const r = await this.http('/partner/auth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credentials', client_id: env().MDI_CLIENT_ID, client_secret: env().MDI_CLIENT_SECRET, scope: '*' }),
    });
    if (!r.ok) throw new MdiError(r.status >= 500 ? r.status : 401, '/partner/auth/token');
    const t = (await r.json()) as { access_token: string; expires_in: number };
    this.token = { value: t.access_token, expires: Date.now() + Math.max(t.expires_in - 120, 30) * 1000 };
    return t.access_token;
  }

  private async http(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(env().MDI_BASE_URL + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new MdiError(null, path.replace(/[0-9a-f-]{36}/g, ':id').split('?')[0]);
    }
  }

  private async call<T = Json>(method: string, path: string, body?: Json | FormData, retry = true): Promise<T> {
    const form = body instanceof FormData;
    const r = await this.http(path, {
      method,
      headers: { Authorization: `Bearer ${await this.login()}`, Accept: 'application/json', ...(body && !form && { 'Content-Type': 'application/json' }) },
      body: form ? body : body && JSON.stringify(body),
    });
    if (r.status === 401 && retry) {
      this.token = undefined;
      return this.call(method, path, body, false);
    }
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { errors?: Json };
      throw new MdiError(r.status, path.replace(/[0-9a-f-]{36}/g, ':id').split('?')[0], Object.keys(j.errors ?? {}).slice(0, 10));
    }
    return (await r.json().catch(() => ({}))) as T;
  }

  createPatient = (b: Json) => this.call('POST', '/partner/patients', b);
  updatePatient = (p: string, b: Json) => this.call('PATCH', `/partner/patients/${id(p)}`, b);
  getPatient = (p: string) => this.call('GET', `/partner/patients/${id(p)}`);
  createCase = (b: Json) => this.call('POST', '/partner/cases', b);
  getCase = (c: string) => this.call('GET', `/partner/cases/${id(c)}`);
  caseStatuses = (c: string) => this.call<Json[]>('GET', `/partner/cases/${id(c)}/statuses`);
  prescriptions = (c: string) => this.call<Json[]>('GET', `/partner/cases/${id(c)}/prescriptions`);
  orders = (c: string) => this.call<Json[]>('GET', `/partner/cases/${id(c)}/orders`);
  notes = (c: string) => this.call<Json[]>('GET', `/partner/cases/${id(c)}/notes?type=clinical_note`);
  attachFile = (c: string, f: string) => this.call('POST', `/partner/cases/${id(c)}/files/${id(f)}`);
  videoLink = (c: string) => this.call<{ video_consult_url: string }>('POST', `/partner/cases/${id(c)}/video-consult/link`);
  messages = (p: string) => this.call<Json[]>('GET', `/partner/patients/${id(p)}/messages`);
  /**
   * The published request schema lists only `files`, although every message in
   * the response has `text`. Confirm the field name in the sandbox.
   */
  sendMessage = (p: string, text: string, files: string[]) =>
    this.call('POST', `/partner/patients/${id(p)}/messages`, { text, files: files.map((f) => ({ id: f })) });

  async caseByExternalId(ref: string): Promise<Json | null> {
    try {
      return await this.call('GET', `/partner/cases/by-external-id/${id(ref)}?external_id=${id(ref)}`);
    } catch (e) {
      if (e instanceof MdiError && e.status === 404) return null;
      throw e;
    }
  }

  async uploadFile(name: string, mimeType: string, body: Buffer): Promise<string> {
    const f = new FormData();
    f.append('file', new Blob([new Uint8Array(body)], { type: mimeType }), name);
    f.append('name', name);
    return (await this.call('POST', '/partner/files', f)).file_id as string;
  }
}
