import { describe, expect, it, vi, afterEach } from 'vitest';
import { BrowserApi, ApiError } from './api.js';

// Transport-only unit fixtures; no product data or real credentials.
const requestId = '11111111-1111-4111-8111-111111111111';
const user = { id: requestId, name: 'Synthetic client fixture', login: 'unit.admin', role: 'SUPER_ADMIN',
  outlet_id: null, active: true, mfa_enrolled: true, password_set: true };
const session = (access = 'synthetic-access') => ({ access_token: access, expires_in: 900, scope: 'FULL', user, csrf_token: 'c'.repeat(43) });
function success(data: unknown) { return new Response(JSON.stringify({ data, request_id: requestId }), { status: 200 }); }
function failure(status: number, code: string) {
  return new Response(JSON.stringify({ error: { code, message: 'Synthetic server rejection', retryable: false, details: {} }, request_id: requestId }), { status });
}
afterEach(() => { vi.restoreAllMocks(); });

describe('Markora browser session transport', () => {
  it('uses credentials and session CSRF with in-memory access, and never writes tokens to Web Storage', async () => {
    const storage = vi.spyOn(Storage.prototype, 'setItem');
    const fetcher = vi.fn<typeof fetch>(async (input) => success(String(input).endsWith('/auth/login') ? session() : { status: 'UPDATED' }));
    const client = new BrowserApi(fetcher);
    await client.login('unit.admin', 'Synthetic password'); await client.request('/super/outlets', 'POST', { id: requestId });
    const init = fetcher.mock.calls[1]![1]!;
    expect(init.credentials).toBe('include'); expect(new Headers(init.headers).get('Authorization')).toBe('Bearer synthetic-access');
    expect(new Headers(init.headers).get('X-CSRF-Token')).toBe('c'.repeat(43)); expect(storage).not.toHaveBeenCalled();
    client.clear(); expect(client.snapshot().phase).toBe('signed-out');
  });

  it('recovers CSRF on reload and serializes one refresh for concurrent requests', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      const path = String(input);
      return success(path.endsWith('/auth/csrf') ? { csrf_token: 'c'.repeat(43) } : path.endsWith('/auth/refresh') ? session() : { status: 'READ' });
    });
    const client = new BrowserApi(fetcher);
    await Promise.all([client.request('/me'), client.request('/me/sessions')]);
    expect(fetcher.mock.calls.filter(call => String(call[0]).endsWith('/auth/csrf'))).toHaveLength(1);
    expect(fetcher.mock.calls.filter(call => String(call[0]).endsWith('/auth/refresh'))).toHaveLength(1);
    const refresh = fetcher.mock.calls.find(call => String(call[0]).endsWith('/auth/refresh'))![1]!;
    expect(JSON.parse(String(refresh.body))).toEqual({ channel: 'BROWSER' }); expect(new Headers(refresh.headers).get('X-CSRF-Token')).toBe('c'.repeat(43));
  });

  it('requires sign-in after an uncertain rotation and never automatically retries the refresh token', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      if (String(input).endsWith('/auth/refresh')) throw new TypeError('Synthetic network failure');
      return success({ csrf_token: 'c'.repeat(43) });
    });
    const client = new BrowserApi(fetcher); await client.restore();
    expect(client.snapshot().phase).toBe('signed-out'); expect(client.snapshot().message).toContain('could not be confirmed');
    expect(fetcher.mock.calls.filter(call => String(call[0]).endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('never accepts native refresh credentials as a browser session', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => success(String(input).endsWith('/auth/csrf') ? { csrf_token: 'c'.repeat(43) } : {
      access_token: 'native-access', expires_in: 900, scope: 'FULL', user, refresh_token: 'r'.repeat(43)
    }));
    const client = new BrowserApi(fetcher); await client.restore(); expect(client.snapshot().phase).toBe('signed-out');
    expect(JSON.stringify(client.snapshot())).not.toContain('r'.repeat(43));
  });

  it.each(['MFA_INVALID', 'AUTH_FAILED'])('does not repeat a rejected %s verification or rotate an otherwise valid session', async code => {
    const fetcher = vi.fn<typeof fetch>(async input => String(input).endsWith('/auth/login') ? success(session()) : failure(401, code));
    const client = new BrowserApi(fetcher); await client.login('unit.admin', 'Synthetic password');
    await expect(client.request('/auth/mfa/confirm', 'POST', { code: '000000' })).rejects.toBeInstanceOf(ApiError);
    expect(fetcher.mock.calls).toHaveLength(2); expect(client.snapshot().phase).toBe('authenticated');
  });

  it('refreshes expired access before a protected request and retries a rejected authorization once', async () => {
    let rejected = false;
    const fetcher = vi.fn<typeof fetch>(async input => {
      const path = String(input);
      if (path.endsWith('/auth/login')) return success(session('first-access'));
      if (path.endsWith('/auth/csrf')) return success({ csrf_token: 'c'.repeat(43) });
      if (path.endsWith('/auth/refresh')) return success(session('next-access'));
      if (!rejected) { rejected = true; return failure(401, 'AUTH_REQUIRED'); }
      return success({ status: 'READ' });
    });
    const client = new BrowserApi(fetcher); await client.login('unit.admin', 'Synthetic password');
    const nextTime = Date.now() + 901000; vi.spyOn(Date, 'now').mockReturnValue(nextTime);
    expect(await client.request('/me')).toEqual({ status: 'READ' });
    expect(fetcher.mock.calls.filter(call => String(call[0]).endsWith('/auth/refresh'))).toHaveLength(2);
    expect(fetcher.mock.calls.filter(call => String(call[0]).endsWith('/me'))).toHaveLength(2);
  });

  it.each(['MFA_REQUIRED', 'ACCOUNT_DISABLED', 'OUTLET_FORBIDDEN'])('clears access when the server returns %s', async code => {
    const client = new BrowserApi(async input => String(input).endsWith('/auth/login') ? success(session()) : failure(403, code));
    await client.login('unit.admin', 'Synthetic password'); await expect(client.request('/admin/outlets')).rejects.toBeInstanceOf(ApiError);
    expect(client.snapshot().phase).toBe('signed-out');
  });

  it('keeps logout failures visible and clears the session only after server revocation', async () => {
    let unavailable = true;
    const client = new BrowserApi(async input => {
      if (String(input).endsWith('/auth/login')) return success(session());
      return unavailable ? failure(503, 'DEPENDENCY_UNAVAILABLE') : new Response(null, { status: 204 });
    });
    await client.login('unit.admin', 'Synthetic password'); await expect(client.logout()).rejects.toBeInstanceOf(ApiError);
    expect(client.snapshot().phase).toBe('authenticated'); unavailable = false; await client.logout(); expect(client.snapshot().phase).toBe('signed-out');
  });
});
