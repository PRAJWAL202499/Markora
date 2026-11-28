import { API_BASE_PATH, errorResponseSchema, tokenResultSchema, type TokenResult, type User } from '@markora/contracts';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly requestId?: string) { super(message); }
}
export type AuthState = {
  phase: 'checking' | 'authenticated' | 'signed-out' | 'unavailable';
  user: User | null; scope: 'BOOTSTRAP' | 'FULL' | null; message: string;
};
export class BrowserApi {
  private access: string | undefined;
  private csrf: string | undefined;
  private expiresAt = 0;
  private refreshPending: Promise<void> | undefined;
  private readonly listeners = new Set<() => void>();
  private state: AuthState = { phase: 'checking', user: null, scope: null, message: '' };
  constructor(private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {}
  snapshot = (): AuthState => this.state;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(state: AuthState) { this.state = state; this.listeners.forEach(listener => listener()); }
  clear(message = '') {
    this.access = undefined; this.csrf = undefined; this.expiresAt = 0;
    this.update({ phase: 'signed-out', user: null, scope: null, message });
  }
  private accept(input: unknown): void {
    const parsed = tokenResultSchema.safeParse(input);
    if (!parsed.success) throw new ApiError(503, 'INVALID_RESPONSE', 'Markora returned an invalid browser session.');
    const result = parsed.data;
    if (!('csrf_token' in result)) throw new ApiError(503, 'INVALID_RESPONSE', 'Markora returned an invalid browser session.');
    this.access = result.access_token; this.csrf = result.csrf_token; this.expiresAt = Date.now() + result.expires_in * 1000;
    this.update({ phase: 'authenticated', user: result.user, scope: result.scope, message: '' });
  }
  async restore(): Promise<void> {
    if (this.state.phase === 'authenticated') return;
    this.update({ ...this.state, phase: 'checking', message: '' });
    try { await this.refresh(); }
    catch (error) {
      if (error instanceof ApiError && error.code === 'SESSION_REFRESH_UNCERTAIN') return;
      if (error instanceof ApiError && [401,403].includes(error.status)) this.clear();
      else this.update({ phase: 'unavailable', user: null, scope: null, message: errorMessage(error) });
    }
  }
  async login(login: string, password: string, factor: { totp_code?: string; recovery_code?: string } = {}) {
    if (this.refreshPending) await this.refreshPending.catch(() => undefined);
    this.accept(await this.transport('/auth/login', 'POST', { login: login.trim(), password, channel: 'BROWSER', ...factor }, false));
  }
  async setPassword(token: string, password: string, reset: boolean) {
    return this.transport(reset ? '/auth/password-reset' : '/auth/activate', 'POST', { token, password }, false);
  }
  refresh(): Promise<void> {
    if (this.refreshPending) return this.refreshPending;
    let rotationAttempted = false;
    this.refreshPending = this.lock(async () => {
      const csrf = await this.transport('/auth/csrf', 'POST', { channel: 'BROWSER' }, false) as { csrf_token: string };
      if (typeof csrf.csrf_token !== 'string') throw new ApiError(503, 'INVALID_RESPONSE', 'Markora returned an invalid session.');
      this.csrf = csrf.csrf_token;
      rotationAttempted = true;
      this.accept(await this.transport('/auth/refresh', 'POST', { channel: 'BROWSER' }, false, this.csrf));
    }).catch(error => {
      if (error instanceof ApiError && [401,403].includes(error.status)) this.clear('Your session expired. Sign in again.');
      else if (rotationAttempted) {
        this.clear('Your session refresh could not be confirmed. Sign in again.');
        throw new ApiError(0, 'SESSION_REFRESH_UNCERTAIN', 'Your session refresh could not be confirmed. Sign in again.');
      }
      throw error;
    }).finally(() => { this.refreshPending = undefined; });
    return this.refreshPending;
  }
  async request<T = unknown>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET', body?: unknown): Promise<T> {
    if (!this.access || this.expiresAt - Date.now() < 30000) await this.refresh();
    try { return await this.transport(path, method, body, true) as T; }
    catch (error) {
      if (error instanceof ApiError && error.status === 401 && ['AUTH_REQUIRED', 'TOKEN_EXPIRED'].includes(error.code)) {
        await this.refresh();
        return await this.transport(path, method, body, true) as T;
      }
      if (error instanceof ApiError && error.code === 'MFA_REQUIRED' && this.state.scope === 'FULL') {
        this.clear('Sign in with multi-factor verification to continue.');
      }
      if (error instanceof ApiError && ['ACCOUNT_DISABLED', 'OUTLET_FORBIDDEN'].includes(error.code)) {
        this.clear('Your account access is unavailable. Contact your Markora administrator.');
      }
      throw error;
    }
  }
  async logout(): Promise<void> {
    if (this.refreshPending) await this.refreshPending.catch(() => undefined);
    await this.lock(async () => {
      try {
        if (!this.csrf) {
          const csrf = await this.transport('/auth/csrf', 'POST', { channel: 'BROWSER' }, false) as { csrf_token: string };
          this.csrf = csrf.csrf_token;
        }
        await this.transport('/auth/logout', 'POST', { channel: 'BROWSER' }, false, this.csrf);
      } catch (error) { if (!(error instanceof ApiError) || error.status !== 401) throw error; }
      this.clear();
    });
  }
  private async lock<T>(operation: () => Promise<T>): Promise<T> {
    // Web Locks coordinate cookie rotation across tabs; the promise also serializes this tab.
    return await (typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('Markora browser refresh', operation) : operation());
  }
  private async transport(path: string, method: string, body: unknown, authenticated: boolean, csrf = this.csrf): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (authenticated && this.access) headers.Authorization = 'Bearer ' + this.access;
    if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
    let response: Response;
    try {
      response = await this.fetcher(API_BASE_PATH + path, { method, headers, credentials: 'include',
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    } catch { throw new ApiError(0, 'NETWORK_ERROR', 'Cannot connect to Markora. Check your connection and try again.'); }
    if (response.status === 204) return null;
    if (response.ok && response.headers.get('Content-Type')?.startsWith('text/csv')) return response.blob();
    let result: unknown;
    try { result = await response.json(); } catch { throw new ApiError(503, 'INVALID_RESPONSE', 'Cannot read the Markora response. Try again.'); }
    if (!response.ok) {
      const failure = errorResponseSchema.safeParse(result);
      if (failure.success) throw new ApiError(response.status, failure.data.error.code, failure.data.error.message, failure.data.request_id);
      throw new ApiError(response.status, 'API_ERROR', 'Markora could not complete this request.');
    }
    if (typeof result !== 'object' || result === null || !('data' in result)) throw new ApiError(503, 'INVALID_RESPONSE', 'Cannot read the Markora response.');
    return result.data;
  }
}
export const browserApi = new BrowserApi();
export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Markora could not complete this request. Try again.';
}
export type BrowserTokenResult = Extract<TokenResult, { csrf_token: string }>;
