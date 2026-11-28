// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../apps/web/src/App.js';
import { BrowserApi } from '../../apps/web/src/lib/api.js';
import { provisionFirstSuperAdmin } from '../../apps/api/src/modules/auth/provision.js';
import { totp } from '../../apps/api/src/security/crypto.js';
import { fixture, type Fixture, TEST_ORIGIN, TEST_PASSWORD, TEST_REASON } from './p02-fixture.js';

let f: Fixture;
let apiProcess: ChildProcess, apiBase: string;
const wireFetch = globalThis.fetch, serverLog: string[] = [];
// Enrollment UI can show secrets; never include its DOM in CI failure output.
configure({ getElementError: message => new Error((message ?? 'UI assertion failed').split('\n')[0]) });
beforeAll(async () => {
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  apiBase = 'http://127.0.0.1:' + port;
  apiProcess = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/dev.ts'], {
    cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(port), LOG_LEVEL: 'info' }
  });
  apiProcess.stdout?.on('data', bytes => serverLog.push(String(bytes)));
  apiProcess.stderr?.on('data', bytes => serverLog.push(String(bytes)));
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try { if ((await wireFetch(apiBase + '/api/v1/health/live')).status === 200) { ready = true; break; } } catch { /* Starting. */ }
    if (apiProcess.exitCode !== null) break;
    await delay(100);
  }
  if (!ready) throw new Error('Disposable UI API failed to start; no server secrets included');
  f = await fixture(apiBase);
});
beforeEach(async () => { await f.reset(); serverLog.length = 0; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
afterAll(async () => {
  await f?.close();
  if (apiProcess && apiProcess.exitCode === null) {
    const stopped = once(apiProcess, 'exit'); apiProcess.kill(); await stopped;
  }
});

function browserClient() {
  let cookie = '';
  // Actual Node/Express HTTP transport and PostgreSQL, not mock business responses.
  // The jar models HttpOnly/path handling; hosted cookie acceptance is separate.
  const fetcher: typeof fetch = async (input, init) => {
    const path = String(input);
    const headers = new Headers(init?.headers); headers.set('Origin', TEST_ORIGIN);
    if (cookie && path.startsWith('/api/v1/auth/')) headers.set('Cookie', cookie);
    const result = await wireFetch(apiBase + path, { ...init, headers });
    const cookies = result.headers.getSetCookie();
    if (cookies.length) cookie = cookies[0]!.split(';')[0]!;
    return new Response(result.status === 204 ? null : await result.text(), { status: result.status, headers: { 'Content-Type': 'application/json' } });
  };
  vi.stubGlobal('fetch', fetcher);
  return new BrowserApi(fetcher);
}
function mount(client: BrowserApi, path: string) {
  return render(<MemoryRouter initialEntries={[path]}><App client={client} /></MemoryRouter>);
}
function fill(label: string, value: string, root: Pick<typeof screen, 'getByLabelText'> = screen) {
  fireEvent.change(root.getByLabelText(label), { target: { value } });
}
async function confirm() {
  const dialog = within(await screen.findByRole('dialog'));
  fill('Reason', TEST_REASON, dialog);
  fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}
async function signedSuper() {
  const admin = await f.superAdmin(), client = browserClient();
  await client.login('fixture.super', TEST_PASSWORD, { recovery_code: admin.codes[0]! });
  return { admin, client };
}

describe('Markora React → Express → disposable PostgreSQL journeys', () => {
  it('activates the first administrator, confirms MFA and creates outlet/employee accounts through the UI', async () => {
    const storageWrite = vi.spyOn(Storage.prototype, 'setItem');
    const id = randomUUID(), token = await provisionFirstSuperAdmin(f.migrator, { id, login: 'synthetic.ui.super', name: 'Synthetic UI administrator' });
    const client = browserClient();
    const activation = mount(client, '/admin/activate#token=' + token.activation_token);
    fill('New password', TEST_PASSWORD); fill('Confirm password', TEST_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    expect(await screen.findByText('Your password has been set.')).toBeInTheDocument();
    activation.unmount(); mount(client, '/admin/login');
    fill('Login', 'synthetic.ui.super'); fill('Password', TEST_PASSWORD);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Set up multi-factor verification' });
    fireEvent.click(screen.getByRole('button', { name: 'Set up authenticator' }));
    await screen.findByRole('heading', { name: '2. Save your recovery codes privately' });
    const seed = document.querySelector('.secret-value')!.textContent!;
    expect(document.querySelectorAll('.recovery-grid code')).toHaveLength(8);
    fireEvent.click(screen.getByLabelText('I saved my recovery codes privately'));
    fill('Verification code', totp(seed, Math.floor(Date.now() / 30000)));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm MFA' }));
    await screen.findByRole('heading', { name: 'Attendance overview' });
    fireEvent.click(screen.getByRole('link', { name: 'Outlets' }));
    await screen.findByRole('heading', { name: 'No outlets configured' });
    fireEvent.click(screen.getByRole('button', { name: 'Create outlet' }));
    fill('Outlet name', 'Synthetic UI outlet'); fill('Code', 'UI_OUTLET');
    fireEvent.click(screen.getByRole('button', { name: 'Save outlet' }));
    await screen.findByText('Outlet saved.');
    fireEvent.click(screen.getByRole('link', { name: 'Employees' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create employee' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Create employee' }));
    const editor = within(await screen.findByRole('dialog'));
    fill('Name', 'Synthetic UI employee', editor); fill('Login', 'synthetic.ui.employee', editor);
    fireEvent.click(editor.getByRole('button', { name: 'Create account' }));
    await screen.findByText('Employee account created.');
    expect((screen.getByRole('textbox', { name: 'Account access link' }) as HTMLTextAreaElement).value).toContain('/admin/activate#token=');
    await screen.findByRole('link', { name: 'Synthetic UI employee' });
    const state = (await f.migrator.query("SELECT s.state,s.version FROM attendance_private.attendance_state s JOIN attendance_private.users u ON u.id=s.employee_id WHERE u.login='synthetic.ui.employee'")).rows[0];
    expect(state).toEqual({ state: 'OUT', version: '0' });
    expect(storageWrite).not.toHaveBeenCalled(); expect(serverLog.join('')).not.toContain(seed);
  });

  it('searches employees, approves a replacement, revokes devices and deactivates the account with confirmations', async () => {
    const { admin, client } = await signedSuper(), outletId = await f.outlet(admin.session);
    const employee = await f.employee(admin.session, outletId), first = await f.device(employee.session);
    mount(client, '/admin/employees');
    fill('Search employees', 'parameter'); fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await screen.findByRole('link', { name: /Synthetic employee/ }));
    await screen.findByText('New registration');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' })); await confirm();
    await screen.findByText('Device approved.');
    const oldSession = await f.loginNative(employee.login, first.id), next = await f.device(employee.session);
    const replacement = await f.call('post', '/me/device-change-requests', employee.session, { pending_device_id: next.id, reason: TEST_REASON }).expect(201);
    expect(replacement.body.data.status).toBe('PENDING');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh devices' }));
    await screen.findByText('Replacement requested');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByLabelText('Revoke the previous approved phone')).toBeChecked(); await confirm();
    await f.call('get', '/me', oldSession).expect(401);
    await waitFor(() => expect(screen.getAllByText('ACTIVE')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' })); await confirm();
    await screen.findByText('Device revoked.');
    fireEvent.click(screen.getByRole('link', { name: '← Employees' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Deactivate' })); await confirm();
    await screen.findByText('Employee deactivated.');
    await f.call('post', '/auth/login', undefined, { login: employee.login, password: TEST_PASSWORD, channel: 'NATIVE' }).expect(401);
  });

  it('creates and deactivates an outlet administrator and denies another outlet’s employee details', async () => {
    const { admin, client } = await signedSuper(), outletA = await f.outlet(admin.session), outletB = await f.outlet(admin.session);
    mount(client, '/admin/admins');
    fireEvent.click(screen.getByRole('button', { name: 'Create administrator' }));
    const editor = within(await screen.findByRole('dialog'));
    fill('Name', 'Synthetic UI outlet administrator', editor); fill('Login', 'synthetic.ui.outletadmin', editor);
    await waitFor(() => expect(editor.getByLabelText('Outlet')).toBeInTheDocument()); fill('Outlet', outletA, editor);
    fireEvent.click(editor.getByRole('button', { name: 'Create account' })); await screen.findByText('Administrator created.');
    expect((screen.getByRole('textbox', { name: 'Administrator access link' }) as HTMLTextAreaElement).value).toContain('/admin/activate#token=');
    fireEvent.click(within((await screen.findByText('Synthetic UI outlet administrator')).closest('tr')!).getByRole('button', { name: 'Edit account' }));
    const editing = within(await screen.findByRole('dialog'));
    fireEvent.click(editing.getByLabelText('Account active')); fill('Reason', TEST_REASON, editing);
    fireEvent.click(editing.getByLabelText('I confirm this access change and session revocation'));
    fireEvent.click(editing.getByRole('button', { name: 'Save account' })); await screen.findByText('Administrative access updated.');
    expect((await f.migrator.query("SELECT active FROM attendance_private.users WHERE login='synthetic.ui.outletadmin'")).rows[0].active).toBe(false);
    cleanup();
    const ownAdmin = await f.outletAdmin(admin.session, outletA), otherEmployee = await f.employee(admin.session, outletB), ownClient = browserClient();
    await ownClient.login(ownAdmin.login, TEST_PASSWORD, { recovery_code: ownAdmin.codes[0]! });
    mount(ownClient, '/admin/employees/' + otherEmployee.id);
    await screen.findByRole('heading', { name: 'Access unavailable' });
    expect(screen.queryByRole('link', { name: 'Administrators' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Outlets' })).not.toBeInTheDocument();
  });

  it('regenerates recovery codes, protects the last super-admin MFA and revokes the current browser session', async () => {
    const { admin, client } = await signedSuper(); mount(client, '/admin/security'); await screen.findByText('This session');
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate recovery codes' }));
    const dialog = within(await screen.findByRole('dialog'));
    fill('Current password', TEST_PASSWORD, dialog); fireEvent.click(dialog.getByLabelText('Use a recovery code'));
    fill('Recovery code', admin.codes[1]!, dialog); await confirm(); await screen.findByText('Recovery codes regenerated.');
    const codes = (screen.getByRole('textbox', { name: 'New recovery codes' }) as HTMLTextAreaElement).value.split('\n'); expect(codes).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove MFA' }));
    const removing = within(await screen.findByRole('dialog'));
    fill('Current password', TEST_PASSWORD, removing); fill('Recovery code', codes[0]!, removing); fill('Reason', TEST_REASON, removing);
    fireEvent.click(removing.getByRole('button', { name: 'Confirm' }));
    await screen.findByText('The last verified super administrator requires operator recovery.');
    fireEvent.click(removing.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(screen.getByText('This session').closest('tr')!).getByRole('button', { name: 'Revoke session' }));
    const revoking = within(await screen.findByRole('dialog')); fill('Reason', TEST_REASON, revoking);
    fireEvent.click(revoking.getByRole('button', { name: 'Confirm' }));
    await screen.findByRole('heading', { name: 'Sign in to Markora' });
    expect(screen.getByText('Your session was revoked. Sign in again.')).toBeInTheDocument(); expect(serverLog.join('')).not.toContain(codes[0]);
  });

  it('provisions and rotates a show-once terminal credential and registers an unpaired display through the UI', async () => {
    const { admin, client } = await signedSuper(); await f.outlet(admin.session); mount(client, '/admin/hardware');
    fireEvent.click(screen.getByRole('button', { name: 'Provision terminal' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Provision' })).toBeEnabled());
    fill('Label', 'Synthetic UI R307 terminal'); fireEvent.click(screen.getByRole('button', { name: 'Provision' }));
    await screen.findByRole('textbox', { name: 'Terminal credential' });
    expect((screen.getByRole('textbox', { name: 'Terminal credential' }) as HTMLTextAreaElement).value).toContain('Secret (base64url):');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Rotate key' })); await confirm(); await screen.findByText('Terminal key rotated.');
    expect((screen.getByRole('textbox', { name: 'Terminal credential' }) as HTMLTextAreaElement).value).toContain('Old keys expire:');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('link', { name: 'Displays' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Register display' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Register' })).toBeEnabled());
    fill('Label', 'Synthetic UI display'); fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await screen.findByText('Display registration created.'); await screen.findByText('UNPAIRED');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' })); await screen.findByRole('heading', { name: 'Sign in to Markora' });
  });

  it('shows an expired reset-link error and consumes a replacement link without bypassing MFA', async () => {
    const admin = await f.superAdmin(), token = await f.call('post', '/super/admins/' + admin.session.userId + '/activation', admin.session, { reason: TEST_REASON }).expect(201);
    await f.migrator.query("UPDATE attendance_private.password_tokens SET issued_at=now()-INTERVAL '2 days',expires_at=now()-INTERVAL '1 day'");
    const client = browserClient(), expired = mount(client, '/admin/password-reset#token=' + token.body.data.activation_token);
    fill('New password', TEST_PASSWORD); fill('Confirm password', TEST_PASSWORD); fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    await screen.findByText('This link is invalid or expired. Request a new link.'); expired.unmount();
    const next = await f.call('post', '/super/admins/' + admin.session.userId + '/activation', admin.session, { reason: TEST_REASON }).expect(201);
    mount(client, '/admin/password-reset#token=' + next.body.data.activation_token);
    fill('New password', TEST_PASSWORD); fill('Confirm password', TEST_PASSWORD); fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    await screen.findByText('Your password has been set.'); await f.call('get', '/me', admin.session).expect(401);
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER' }).set('Origin', TEST_ORIGIN).expect(401);
  });
});
