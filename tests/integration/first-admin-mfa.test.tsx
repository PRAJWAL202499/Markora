// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginSchema } from '@markora/contracts';
import { App } from '../../apps/web/src/App.js';
import { BrowserApi } from '../../apps/web/src/lib/api.js';
import { provisionFirstSuperAdmin } from '../../apps/api/src/modules/auth/provision.js';
import { totp } from '../../apps/api/src/security/crypto.js';
import { fixture, type Fixture, TEST_ORIGIN, TEST_PASSWORD } from './p02-fixture.js';

// Enrollment and request fixtures contain secrets. Keep them out of failure DOM dumps.
configure({ getElementError: message => new Error((message ?? 'UI assertion failed').split('\n')[0]) });

let f: Fixture;
let apiProcess: ChildProcess, apiBase: string;
const wireFetch = globalThis.fetch;
beforeAll(async () => {
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  apiBase = 'http://127.0.0.1:' + port;
  apiProcess = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/dev.ts'], {
    cwd: process.cwd(), windowsHide: true, stdio: 'ignore',
    env: { ...process.env, PORT: String(port), LOG_LEVEL: 'silent' }
  });
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      if ((await wireFetch(apiBase + '/api/v1/health/live')).status === 200) { ready = true; break; }
    } catch { /* Starting. */ }
    if (apiProcess.exitCode !== null) break;
    await delay(100);
  }
  if (!ready) throw new Error('Disposable MFA test API failed to start');
  f = await fixture(apiBase);
});
beforeEach(async () => { await f.reset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
afterAll(async () => {
  await f?.close();
  if (apiProcess && apiProcess.exitCode === null) {
    const stopped = once(apiProcess, 'exit');
    apiProcess.kill(); await stopped;
  }
});

async function activatedFirstAdmin() {
  const id = randomUUID(), login = 'test.first.mfa';
  const token = await provisionFirstSuperAdmin(f.migrator, { id, login, name: 'Synthetic first MFA administrator' });
  await f.call('post', '/auth/activate', undefined, { token: token.activation_token, password: TEST_PASSWORD }).expect(200);
  return { id, login };
}

function browserClient() {
  let cookie = '';
  const loginPayloads: Record<string, unknown>[] = [];
  const loginStatuses: number[] = [];
  // Real Express HTTP requests and disposable PostgreSQL. Only cookie storage is modeled.
  const fetcher: typeof fetch = async (input, init) => {
    const path = String(input);
    const method = (init?.method ?? 'GET').toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
    const outgoing = request(apiBase)[method](path).set('Origin', TEST_ORIGIN);
    new Headers(init?.headers).forEach((value, name) => outgoing.set(name, value));
    if (cookie && path.startsWith('/api/v1/auth/')) outgoing.set('Cookie', cookie);
    if (init?.body !== undefined) outgoing.send(String(init.body));
    const response = await outgoing;
    if (path === '/api/v1/auth/login') {
      loginPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      loginStatuses.push(response.status);
    }
    const cookies = response.headers['set-cookie'] as string[] | undefined;
    if (cookies?.length) cookie = cookies[0]!.split(';')[0]!;
    return new Response(response.status === 204 ? null : JSON.stringify(response.body), {
      status: response.status, headers: { 'Content-Type': 'application/json' }
    });
  };
  vi.stubGlobal('fetch', fetcher);
  return { client: new BrowserApi(fetcher), loginPayloads, loginStatuses };
}

async function mountLogin(client: BrowserApi) {
  render(<MemoryRouter initialEntries={['/admin/login']}><App client={client} /></MemoryRouter>);
  await waitFor(() => expect(client.snapshot().phase).toBe('signed-out'));
}

function fill(label: string, value: string, autofilled = false) {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  if (autofilled) {
    // Password managers can update native values without dispatching React change events.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  } else {
    fireEvent.change(input, { target: { value } });
  }
}

function invalidTotp(seed: string) {
  const step = Math.floor(Date.now() / 30000);
  const valid = [-2, -1, 0, 1, 2].map(offset => totp(seed, step + offset));
  return ['000000', '000001', '000002', '000003', '000004', '000005'].find(code => !valid.includes(code))!;
}

describe('first-super-admin MFA sign-in regressions', () => {
  it.each(['typed', 'autofilled', 'autofilled password'] as const)(
    'completes initial enrollment with %s credentials and a blank verification field', async mode => {
      const admin = await activatedFirstAdmin(), { client, loginPayloads, loginStatuses } = browserClient();
      expect((await f.migrator.query('SELECT user_id FROM attendance_private.admin_mfa WHERE user_id=$1', [admin.id])).rowCount).toBe(0);
      await mountLogin(client);
      fill('Login', admin.login, mode === 'autofilled');
      fill('Password', TEST_PASSWORD, mode !== 'typed');
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(screen.getByRole('heading', { name: 'Verify your sign-in' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await waitFor(() => expect(loginPayloads.length).toBe(1));
      expect(loginStatuses[0]).toBe(200);
      const payload = loginPayloads[0]!;
      // Boolean comparisons avoid printing credential values on an assertion failure.
      expect(payload.login === admin.login).toBe(true);
      expect(payload.password === TEST_PASSWORD).toBe(true);
      expect(payload.channel).toBe('BROWSER');
      expect(Object.hasOwn(payload, 'totp_code')).toBe(false);
      expect(Object.hasOwn(payload, 'recovery_code')).toBe(false);
      expect(loginSchema.safeParse(payload).success).toBe(true);
      await screen.findByRole('heading', { name: 'Set up multi-factor verification' });
      expect(client.snapshot().scope).toBe('BOOTSTRAP');
      expect(client.snapshot().user?.mfa_enrolled).toBe(false);
      const session = (await f.migrator.query('SELECT scope,mfa_verified_at FROM attendance_private.auth_sessions WHERE user_id=$1', [admin.id])).rows[0];
      expect(session).toEqual({ scope: 'BOOTSTRAP', mfa_verified_at: null });
      await expect(client.request('/admin/outlets')).rejects.toMatchObject({ status: 403, code: 'MFA_REQUIRED' });

      fireEvent.click(screen.getByRole('button', { name: 'Set up authenticator' }));
      await screen.findByRole('heading', { name: '2. Save your recovery codes privately' });
      const seed = document.querySelector('.secret-value')!.textContent!;
      fireEvent.click(screen.getByLabelText('I saved my recovery codes privately'));
      fill('Verification code', totp(seed, Math.floor(Date.now() / 30000)));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm MFA' }));
      await screen.findByRole('heading', { name: 'Attendance overview' });
      expect(client.snapshot().scope).toBe('FULL');
      expect(client.snapshot().user?.mfa_enrolled).toBe(true);
      expect((await client.request<{ items: unknown[] }>('/admin/outlets')).items).toHaveLength(0);
      const confirmed = (await f.migrator.query('SELECT confirmed_at FROM attendance_private.admin_mfa WHERE user_id=$1', [admin.id])).rows[0];
      expect(confirmed.confirmed_at).not.toBeNull();
    }
  );

  it('submits an autofilled TOTP for an enrolled administrator', async () => {
    const admin = await f.superAdmin(), { client, loginPayloads, loginStatuses } = browserClient();
    await mountLogin(client);
    fill('Login', 'fixture.super'); fill('Password', TEST_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const code = totp(admin.seed, Math.floor(Date.now() / 30000) + 1);
    fill('Verification code', code, true);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(loginPayloads.length).toBe(1));
    expect(loginStatuses[0]).toBe(200);
    expect(loginPayloads[0]!.totp_code === code).toBe(true);
    expect(Object.hasOwn(loginPayloads[0]!, 'recovery_code')).toBe(false);
    await screen.findByRole('heading', { name: 'Attendance overview' });
    expect(client.snapshot().scope).toBe('FULL');
  });

  it('permits blank-code sign-in during pending enrollment and revokes the other bootstrap session on confirmation', async () => {
    const admin = await activatedFirstAdmin(), first = await f.loginBrowser(admin.login);
    const setup = await f.call('post', '/auth/mfa/setup', first, {}).expect(200);
    const seed = new URL(setup.body.data.provisioning_uri).searchParams.get('secret')!;
    const login = await f.call('post', '/auth/login', undefined, {
      login: admin.login, password: TEST_PASSWORD, channel: 'BROWSER'
    }).set('Origin', TEST_ORIGIN).expect(200);
    expect(login.body.data.scope).toBe('BOOTSTRAP');
    expect(login.body.data.user.mfa_enrolled).toBe(false);
    const second = f.browser(login);
    await f.call('post', '/auth/mfa/confirm', second, { code: totp(seed, Math.floor(Date.now() / 30000)) }).expect(200);
    await f.call('get', '/admin/outlets', second).expect(200);
    await f.call('post', '/auth/mfa/setup', first, {}).expect(401);
    const sessions = (await f.migrator.query('SELECT scope,mfa_verified_at,revoked_at FROM attendance_private.auth_sessions WHERE user_id=$1', [admin.id])).rows;
    expect(sessions.filter(row => row.revoked_at === null)).toHaveLength(1);
    expect(sessions.find(row => row.revoked_at === null)?.scope).toBe('FULL');
    expect(sessions.find(row => row.revoked_at === null)?.mfa_verified_at).not.toBeNull();
  });

  it.each(['TOTP', 'recovery code'] as const)('requires fresh %s verification after enrollment and rejects replay', async method => {
    const admin = await f.superAdmin();
    const factor = method === 'TOTP'
      ? { totp_code: totp(admin.seed, Math.floor(Date.now() / 30000) + 1) }
      : { recovery_code: admin.codes[0]! };
    const input = { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER', ...factor };
    const verified = await f.call('post', '/auth/login', undefined, input).set('Origin', TEST_ORIGIN).expect(200);
    expect(verified.body.data.scope).toBe('FULL');
    expect(verified.body.data.user.mfa_enrolled).toBe(true);
    const session = f.browser(verified);
    await f.call('get', '/admin/outlets', session).expect(200);
    await f.call('post', '/auth/mfa/setup', session, {}).expect(409);
    const replay = await f.call('post', '/auth/login', undefined, input).set('Origin', TEST_ORIGIN).expect(401);
    expect(replay.body.error.code).toBe('AUTH_FAILED');
    expect(replay.headers['set-cookie']).toBeUndefined();
  });

  it.each([
    ['omitted factor', 401], ['empty TOTP', 400], ['empty recovery code', 400],
    ['incorrect TOTP', 401], ['incorrect recovery code', 401], ['both factors', 400]
  ] as const)('rejects an enrolled user with %s without issuing a session', async (attempt, status) => {
    const admin = await f.superAdmin();
    const factors = {
      'omitted factor': {},
      'empty TOTP': { totp_code: '' },
      'empty recovery code': { recovery_code: '' },
      'incorrect TOTP': { totp_code: invalidTotp(admin.seed) },
      'incorrect recovery code': { recovery_code: '00000000-00000000-00000000-00000000' },
      'both factors': { totp_code: totp(admin.seed, Math.floor(Date.now() / 30000) + 1), recovery_code: admin.codes[0]! }
    };
    const before = (await f.migrator.query('SELECT count(*)::int AS count FROM attendance_private.auth_sessions WHERE user_id=$1', [admin.session.userId])).rows[0].count;
    const response = await f.call('post', '/auth/login', undefined, {
      login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER', ...factors[attempt]
    }).set('Origin', TEST_ORIGIN).expect(status);
    expect(response.body.error.code).toBe(status === 400 ? 'VALIDATION_ERROR' : 'AUTH_FAILED');
    expect(response.headers['set-cookie']).toBeUndefined();
    const after = (await f.migrator.query('SELECT count(*)::int AS count FROM attendance_private.auth_sessions WHERE user_id=$1', [admin.session.userId])).rows[0].count;
    expect(after).toBe(before);
    await f.call('post', '/auth/mfa/setup', admin.session, {}).expect(409);
  });

  it.each([
    ['blank', 400], ['malformed', 400], ['incorrect', 401], ['expired', 401]
  ] as const)('rejects a %s enrollment confirmation without promoting the bootstrap session', async (attempt, status) => {
    const admin = await activatedFirstAdmin(), session = await f.loginBrowser(admin.login);
    const setup = await f.call('post', '/auth/mfa/setup', session, {}).expect(200);
    const seed = new URL(setup.body.data.provisioning_uri).searchParams.get('secret')!;
    const codes = { blank: '', malformed: '12345x', incorrect: invalidTotp(seed), expired: totp(seed, Math.floor(Date.now() / 30000)) };
    if (attempt === 'expired') {
      await f.migrator.query("UPDATE attendance_private.admin_mfa SET setup_expires_at=now()-INTERVAL '1 second' WHERE user_id=$1", [admin.id]);
    }
    const response = await f.call('post', '/auth/mfa/confirm', session, { code: codes[attempt] }).expect(status);
    expect(response.body.error.code).toBe(status === 400 ? 'VALIDATION_ERROR' : 'MFA_INVALID');
    const state = (await f.migrator.query(
      'SELECT s.scope,s.mfa_verified_at,m.confirmed_at FROM attendance_private.auth_sessions s JOIN attendance_private.admin_mfa m ON m.user_id=s.user_id WHERE s.user_id=$1', [admin.id]
    )).rows[0];
    expect(state).toEqual({ scope: 'BOOTSTRAP', mfa_verified_at: null, confirmed_at: null });
    await f.call('get', '/admin/outlets', session).expect(403);
  });
});
