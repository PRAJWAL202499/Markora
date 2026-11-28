// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { qrResultSchema } from '@markora/contracts';
import { App } from '../../apps/web/src/App.js';
import { BrowserApi } from '../../apps/web/src/lib/api.js';
import { TEST_ORIGIN, TEST_PASSWORD, TEST_REASON } from './p02-fixture.js';
import { p04Fixture, type P04Fixture } from './p04-fixture.js';
import { decodeRenderedQr } from '../web/decode-qr.js';

configure({ getElementError: message => new Error((message ?? 'UI assertion failed').split('\n')[0]) });
let p: P04Fixture, server: ChildProcess, apiBase: string;
const wireFetch = globalThis.fetch, serverLog: string[] = [];
beforeAll(async () => {
  const probe = createServer(); await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port; await new Promise<void>(resolve => probe.close(() => resolve()));
  apiBase = 'http://127.0.0.1:' + port;
  server = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/dev.ts'], { cwd: process.cwd(), windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: String(port), LOG_LEVEL: 'info' } });
  server.stdout?.on('data', bytes => serverLog.push(String(bytes))); server.stderr?.on('data', bytes => serverLog.push(String(bytes)));
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { if ((await wireFetch(apiBase + '/api/v1/health/live')).status === 200) { ready = true; break; } } catch { /* Starting. */ }
    if (server.exitCode !== null) break; await delay(100);
  }
  if (!ready) throw new Error('Disposable display UI API failed to start');
  p = await p04Fixture(apiBase);
});
beforeEach(async () => { await p.f.reset(); await p.f.migrator.query('TRUNCATE attendance_private.attendance_outbox'); localStorage.clear(); serverLog.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
afterAll(async () => {
  await p?.f.close();
  if (server && server.exitCode === null) { const stopped = once(server, 'exit'); server.kill(); await stopped; }
});
function browser() {
  let cookie = '', lastQr = '';
  // Actual HTTP transport and PostgreSQL. The cookie jar models HttpOnly/path
  // handling; hosted browser cookie policy remains a separate verification.
  const fetcher: typeof fetch = async (input, init) => {
    const path = String(input), headers = new Headers(init?.headers); headers.set('Origin', TEST_ORIGIN);
    if (cookie && path.startsWith('/api/v1/auth/') && init?.credentials !== 'omit') headers.set('Cookie', cookie);
    const result = await wireFetch(apiBase + path, { ...init, headers }), cookies = result.headers.getSetCookie();
    if (cookies.length) cookie = cookies[0]!.split(';')[0]!;
    const text = result.status === 204 ? '' : await result.text();
    if (path === '/api/v1/display/qr' && result.ok) lastQr = qrResultSchema.parse(JSON.parse(text).data).qr_token;
    return new Response(result.status === 204 ? null : text, { status: result.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': result.headers.get('Cache-Control') ?? '' } });
  };
  vi.stubGlobal('fetch', fetcher); return { client: new BrowserApi(fetcher), lastQr: () => lastQr };
}
function mount(client: BrowserApi, path: string) { return render(<MemoryRouter initialEntries={[path]}><App client={client} /></MemoryRouter>); }
function fill(label: string, value: string, root: Pick<typeof screen, 'getByLabelText'> = screen) { fireEvent.change(root.getByLabelText(label), { target: { value } }); }
async function confirm() {
  const dialog = within(await screen.findByRole('dialog')); fill('Reason', TEST_REASON, dialog); fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}
describe('P04 Markora React → Express → disposable PostgreSQL journeys', () => {
  it('registers, issues a show-once token, pairs/render-decodes, revokes and re-pairs through the real UI/API', async () => {
    const admin = await p.f.superAdmin(); await p.f.outlet(admin.session); const { client, lastQr } = browser();
    await client.login('fixture.super', TEST_PASSWORD, { recovery_code: admin.codes[0]! });
    const storageWrite = vi.spyOn(Storage.prototype, 'setItem'), administration = mount(client, '/admin/displays');
    fireEvent.click(await screen.findByRole('button', { name: 'Register display' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Register' })).toBeEnabled());
    fill('Label', 'Synthetic lobby monitor'); fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await screen.findByText('Display registration created.'); fireEvent.click(await screen.findByRole('button', { name: 'Generate pairing token' })); await confirm();
    const token = (await screen.findByRole('textbox', { name: 'Display pairing token' }) as HTMLTextAreaElement).value; expect(token.length).toBe(43);
    fireEvent.click(screen.getByRole('button', { name: 'Done' })); expect(screen.queryByRole('textbox', { name: 'Display pairing token' })).not.toBeInTheDocument();
    expect(document.body.textContent?.includes(token)).toBe(false); administration.unmount();
    const display = mount(client, '/display'), kiosk = within(display.container);
    fill('One-time pairing token', token, kiosk); fireEvent.click(kiosk.getByRole('button', { name: 'Pair display' }));
    const svg = await kiosk.findByRole('img', { name: 'Live attendance QR' }); expect(decodeRenderedQr(svg)).toBe(lastQr());
    expect(kiosk.getByRole('heading', { name: 'Synthetic outlet' })).toBeInTheDocument();
    expect(kiosk.getByLabelText('Refresh countdown')).not.toHaveTextContent('—');
    expect(localStorage.length).toBe(1); expect(storageWrite.mock.calls.every(([key]) => key === 'markora.display.credential')).toBe(true);
    const oldCredential = localStorage.getItem('markora.display.credential')!;
    const management = mount(client, '/admin/displays'), controls = within(management.container);
    await controls.findByText('Synthetic lobby monitor'); expect(controls.getByText('Online')).toBeInTheDocument();
    expect(controls.queryByText('Never seen')).not.toBeInTheDocument(); fireEvent.click(controls.getByRole('button', { name: 'Revoke' })); await confirm();
    fireEvent(window, new Event('focus')); await kiosk.findByRole('heading', { name: 'Pair this display' });
    expect(kiosk.queryByRole('img')).not.toBeInTheDocument(); expect(localStorage.length).toBe(0);
    fireEvent.click(await controls.findByRole('button', { name: 'Re-pair' })); await confirm();
    const nextToken = (await controls.findByRole('textbox', { name: 'Display pairing token' }) as HTMLTextAreaElement).value;
    fireEvent.click(controls.getByRole('button', { name: 'Done' })); fill('One-time pairing token', nextToken, kiosk); fireEvent.click(kiosk.getByRole('button', { name: 'Pair display' }));
    expect(decodeRenderedQr(await kiosk.findByRole('img'))).toBe(lastQr());
    await p.f.call('get', '/display/qr').set('Authorization', 'Display ' + oldCredential).expect(401);
    const safe = serverLog.join('') + p.f.log.join('');
    expect([token, nextToken, oldCredential, localStorage.getItem('markora.display.credential')!].some(secret => safe.includes(secret))).toBe(false);
  }, 25000);
  it('rotates an outlet QR key through the existing outlet administration without returning a signing secret', async () => {
    const admin = await p.f.superAdmin(), outletId = await p.f.outlet(admin.session), { client } = browser();
    await client.login('fixture.super', TEST_PASSWORD, { recovery_code: admin.codes[0]! }); mount(client, '/admin/outlets');
    fireEvent.click(await screen.findByRole('button', { name: 'Rotate QR key' })); await confirm(); await screen.findByText(/QR key rotated for Synthetic outlet/);
    expect(screen.queryByRole('textbox', { name: /credential|secret/i })).not.toBeInTheDocument(); expect(localStorage.length).toBe(0);
    expect((await p.f.migrator.query('SELECT count(*) FROM attendance_private.qr_keys WHERE outlet_id=$1', [outletId])).rows[0].count).toBe('2');
    expect((await p.f.migrator.query("SELECT count(*) FROM attendance_private.audit_log WHERE outlet_id=$1 AND action='QR_KEY_ROTATED'", [outletId])).rows[0].count).toBe('1');
  });
});
