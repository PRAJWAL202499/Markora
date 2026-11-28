import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AppConfig } from '../../config/env.js';

export const DROPBOX_SCOPES = ['files.content.read', 'files.content.write', 'files.metadata.read'] as const;
export const MAX_ARCHIVE_BYTES = 4 * 1024 * 1024;
export type DropboxFile = { id: string; path_display: string; path_lower: string; rev: string; size: number };
export interface ArchiveStore {
  metadata(path: string, signal?: AbortSignal): Promise<DropboxFile | null>;
  upload(path: string, bytes: Buffer, expectedRevision?: string, signal?: AbortSignal): Promise<DropboxFile>;
  download(file: DropboxFile, signal?: AbortSignal): Promise<{ metadata: DropboxFile; bytes: Buffer }>;
}
export class ArchiveError extends Error {
  constructor(readonly code: string, readonly retryAfterSeconds = 0) { super('Private archive operation failed: ' + code); }
}
export function sha256(bytes: Buffer | string) { return createHash('sha256').update(bytes).digest('hex'); }
export function archivePath(root: string, code: string, date: string): string {
  if (!/^[A-Z0-9_-]{2,30}$/.test(code) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || (root && !/^\/(?:[A-Za-z0-9 _-]+(?:\/[A-Za-z0-9 _-]+)*)$/.test(root))) throw new ArchiveError('ARCHIVE_PATH_INVALID');
  return `${root}/AttendanceArchive/${code}/${date.slice(0,4)}/${date.slice(5,7)}/attendance_${code}_${date}.csv`;
}
export function fileMetadata(value: unknown): DropboxFile {
  if (typeof value !== 'object' || !value) throw new ArchiveError('DROPBOX_METADATA_INVALID');
  const f = value as Record<string, unknown>;
  if (!/^id:[A-Za-z0-9_-]+$/.test(String(f.id ?? '')) || typeof f.rev !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(f.rev)
    || typeof f.path_display !== 'string' || typeof f.path_lower !== 'string' || !f.path_display.startsWith('/')
    || typeof f.size !== 'number' || !Number.isSafeInteger(f.size) || f.size < 0 || f.size > MAX_ARCHIVE_BYTES
    || (f['.tag'] !== undefined && f['.tag'] !== 'file')) throw new ArchiveError('DROPBOX_METADATA_INVALID');
  return { id: String(f.id), rev: f.rev, path_display: f.path_display, path_lower: f.path_lower, size: f.size };
}
export function verifyFile(actual: DropboxFile, expected: { path: string; size: number; id?: string; rev?: string }) {
  if (actual.path_display !== expected.path || actual.path_lower !== expected.path.toLowerCase()) throw new ArchiveError('ARCHIVE_PATH_MISMATCH');
  if (expected.id && actual.id !== expected.id) throw new ArchiveError('ARCHIVE_ID_MISMATCH');
  if (expected.rev && actual.rev !== expected.rev) throw new ArchiveError('ARCHIVE_REVISION_MISMATCH');
  if (actual.size !== expected.size) throw new ArchiveError('ARCHIVE_SIZE_MISMATCH');
}
export function verifyDownload(download: { metadata: DropboxFile; bytes: Buffer }, file: DropboxFile, hash: string) {
  verifyFile(download.metadata, { path: file.path_display, id: file.id, rev: file.rev, size: file.size });
  if (download.bytes.length !== file.size) throw new ArchiveError('ARCHIVE_SIZE_MISMATCH');
  if (sha256(download.bytes) !== hash) throw new ArchiveError('ARCHIVE_CHECKSUM_MISMATCH');
}
async function boundedBytes(response: Response): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > MAX_ARCHIVE_BYTES) throw new ArchiveError('ARCHIVE_TOO_LARGE');
      chunks.push(part.value);
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel().catch(() => undefined); }
}
async function json(response: Response): Promise<unknown> {
  try { return JSON.parse((await boundedBytes(response)).toString('utf8')); }
  catch (error) { if (error instanceof ArchiveError) throw error; throw new ArchiveError('DROPBOX_RESPONSE_INVALID'); }
}
async function failure(response: Response): Promise<never> {
  if (response.status === 429) {
    const seconds = Number(response.headers.get('Retry-After'));
    throw new ArchiveError('DROPBOX_RATE_LIMITED', Number.isFinite(seconds) ? Math.max(1, Math.min(3600, Math.ceil(seconds))) : 60);
  }
  // Never forward provider text, request bodies, URLs or credential values to logs.
  throw new ArchiveError(response.status === 401 ? 'DROPBOX_AUTH_FAILED' : response.status === 409 ? 'DROPBOX_CONFLICT' : 'DROPBOX_UNAVAILABLE');
}
export class DropboxClient implements ArchiveStore {
  private accessToken: string | undefined;
  private expiresAt = 0;
  private refreshing: Promise<string> | undefined;
  constructor(private readonly config: NonNullable<AppConfig['dropbox']>, private readonly fetcher: typeof fetch = fetch) {}
  private async request(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    if(signal?.aborted)throw new ArchiveError('JOB_TIME_BUDGET');
    try { return await this.fetcher(url, { ...init, signal: signal?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000), redirect: 'error' }); }
    catch { throw new ArchiveError(signal?.aborted?'JOB_TIME_BUDGET':'DROPBOX_UNAVAILABLE'); }
  }
  private token(signal?: AbortSignal): Promise<string> {
    if (this.accessToken && this.expiresAt > Date.now() + 30000) return Promise.resolve(this.accessToken);
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const response = await this.request('https://api.dropboxapi.com/oauth2/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: this.config.refreshToken, client_id: this.config.appKey, client_secret: this.config.appSecret })
      },signal);
      if (!response.ok) return failure(response);
      const value = await json(response) as Record<string, unknown>;
      if (typeof value?.access_token !== 'string' || !value.access_token || typeof value.expires_in !== 'number' || value.expires_in < 60) throw new ArchiveError('DROPBOX_TOKEN_INVALID');
      if (typeof value.scope === 'string' && value.scope.split(' ').some(scope => !DROPBOX_SCOPES.includes(scope as typeof DROPBOX_SCOPES[number]))) throw new ArchiveError('DROPBOX_SCOPES_INVALID');
      this.accessToken = value.access_token; this.expiresAt = Date.now() + value.expires_in * 1000;
      return this.accessToken;
    })().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  private async authorized(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const call = async () => this.request(url, { ...init, headers: { ...init.headers, Authorization: 'Bearer ' + await this.token(signal) } },signal);
    let response = await call();
    if (response.status === 401) { await response.body?.cancel(); this.accessToken = undefined; response = await call(); }
    return response;
  }
  async metadata(path: string, signal?: AbortSignal): Promise<DropboxFile | null> {
    const response = await this.authorized('https://api.dropboxapi.com/2/files/get_metadata', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, include_deleted: false }) },signal);
    if (response.status === 409) {
      const value = await json(response) as Record<string, unknown>;
      if (typeof value.error_summary === 'string' && value.error_summary.startsWith('path/not_found/')) return null;
      throw new ArchiveError('DROPBOX_CONFLICT');
    }
    if (!response.ok) return failure(response);
    return fileMetadata(await json(response));
  }
  async upload(path: string, bytes: Buffer, expectedRevision?: string, signal?: AbortSignal): Promise<DropboxFile> {
    if (bytes.length > MAX_ARCHIVE_BYTES) throw new ArchiveError('ARCHIVE_TOO_LARGE');
    const response = await this.authorized('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify({ path, mode: expectedRevision ? { '.tag': 'update', update: expectedRevision } : { '.tag': 'add' }, autorename: false, strict_conflict: true, mute: true }) }, body: new Uint8Array(bytes)
    },signal);
    if (!response.ok) return failure(response);
    return fileMetadata(await json(response));
  }
  async download(file: DropboxFile, signal?: AbortSignal) {
    // Dropbox rejects the deprecated separate rev argument. Pin the revision
    // through ReadPath; callers still verify the returned file ID/path/revision.
    const response = await this.authorized('https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { 'Dropbox-API-Arg': JSON.stringify({ path: 'rev:' + file.rev }) } },signal);
    if (!response.ok) return failure(response);
    let metadata: DropboxFile;
    try { metadata = fileMetadata(JSON.parse(response.headers.get('Dropbox-API-Result') ?? 'null')); }
    catch (error) { if (error instanceof ArchiveError) throw error; throw new ArchiveError('DROPBOX_METADATA_INVALID'); }
    return { metadata, bytes: await boundedBytes(response) };
  }
}

// Private operator OAuth only. These helpers are not exposed by Express/Vite.
export function beginDropboxOAuth(appKey: string, redirectUri: string) {
  const verifier = randomBytes(32).toString('base64url'), state = randomBytes(32).toString('base64url');
  const url = new URL('https://www.dropbox.com/oauth2/authorize');
  url.search = new URLSearchParams({ client_id: appKey, response_type: 'code', token_access_type: 'offline', scope: DROPBOX_SCOPES.join(' '), redirect_uri: redirectUri,
    state, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
  return { url: url.href, state, verifier, redirectUri };
}
export async function exchangeDropboxCode(appKey: string, appSecret: string, flow: ReturnType<typeof beginDropboxOAuth>, code: string, returnedState: string, fetcher: typeof fetch = fetch) {
  if (Buffer.byteLength(returnedState) !== Buffer.byteLength(flow.state) || !timingSafeEqual(Buffer.from(returnedState), Buffer.from(flow.state))) throw new ArchiveError('DROPBOX_OAUTH_STATE_INVALID');
  let response: Response;
  try { response = await fetcher('https://api.dropboxapi.com/oauth2/token', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: appKey, client_secret: appSecret, redirect_uri: flow.redirectUri, code_verifier: flow.verifier }) }); }
  catch { throw new ArchiveError('DROPBOX_UNAVAILABLE'); }
  if (!response.ok) return failure(response);
  const result = await json(response) as Record<string, unknown>;
  if (typeof result?.refresh_token !== 'string' || !result.refresh_token) throw new ArchiveError('DROPBOX_REFRESH_TOKEN_MISSING');
  if (typeof result.scope !== 'string' || result.scope.split(' ').sort().join(' ') !== [...DROPBOX_SCOPES].sort().join(' ')) throw new ArchiveError('DROPBOX_SCOPES_INVALID');
  return result.refresh_token;
}
