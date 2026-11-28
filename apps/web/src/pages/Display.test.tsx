import { createHmac } from 'node:crypto';
import { act, cleanup, configure, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_VERSION, type QrResult } from '@markora/contracts';
import { Display } from './Display.js';
import { DisplayController } from '../lib/display.js';
import { decodeRenderedQr } from '../../../../tests/web/decode-qr.js';

// Browser/platform fixtures only. Real React → Express → PostgreSQL pairing is
// covered separately by p04-web.test.tsx. No physical sleep/mobile claim.
configure({ getElementError: message => new Error((message ?? 'UI assertion failed').split('\n')[0]) });
const requestId = '11111111-1111-4111-8111-111111111111', displayId = '22222222-2222-4222-8222-222222222222';
const outlet = { id: requestId, code: 'NORTH', name: 'Synthetic North outlet', timezone: 'Asia/Kolkata' };
const credential = 'd'.repeat(43), pairingToken = 'p'.repeat(43), storageKey = 'markora.display.credential';
const serverStart = Date.parse('2026-11-19T03:30:05Z');
let visible: DocumentVisibilityState, online: boolean;
const patches: { object: object; key: PropertyKey; descriptor: PropertyDescriptor | undefined }[] = [];
function property(object: object, key: PropertyKey, descriptor: PropertyDescriptor) {
  patches.push({ object, key, descriptor: Object.getOwnPropertyDescriptor(object, key) });
  Object.defineProperty(object, key, { configurable: true, ...descriptor });
}
function success(data: unknown) { return new Response(JSON.stringify({ data, request_id: requestId }), { status: 200 }); }
function failure(status: number, code: string, message: string) { return new Response(JSON.stringify({ error: { code, message, retryable: status >= 500, details: {} }, request_id: requestId }), { status }); }
function qrAt(time: number): QrResult {
  const interval = Math.floor(time / 30000), prefix = ['ATT2', outlet.id, 'fixture-k1', interval].join('.');
  return { qr_token: prefix + '.' + createHmac('sha256', Buffer.alloc(32, 42)).update(prefix, 'ascii').digest().subarray(0, 16).toString('base64url'),
    server_time: new Date(time).toISOString(), display_refresh_at: new Date((interval + 1) * 30000).toISOString(), token_valid_until: new Date((interval + 2) * 30000).toISOString(), outlet };
}
function transport() {
  return vi.fn<typeof fetch>(async input => {
    const path = String(input);
    return success(path.endsWith('/pair') ? { display_id: displayId, display_token: credential, outlet } :
      path.endsWith('/heartbeat') ? { server_time: new Date(serverStart + performance.now()).toISOString(), config_version: 2 } : qrAt(serverStart + performance.now()));
  });
}
function pending() { let resolve!: (response: Response) => void; const promise = new Promise<Response>(accept => { resolve = accept; }); return { promise, resolve }; }
function mount(fetcher: typeof fetch, paired = true) {
  if (paired) localStorage.setItem(storageKey, credential);
  const controller = new DisplayController(fetcher);
  const view = render(<MemoryRouter><Display controller={controller} /></MemoryRouter>);
  return { controller, view };
}
async function advance(ms = 0) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
beforeEach(() => {
  localStorage.clear(); vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2001-01-01T00:00:00Z')); visible = 'visible'; online = true;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible);
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks();
  for (const patch of patches.reverse()) {
    if (patch.descriptor) Object.defineProperty(patch.object, patch.key, patch.descriptor); else Reflect.deleteProperty(patch.object, patch.key);
  }
  patches.length = 0; localStorage.clear(); vi.useRealTimers();
});
describe('P04 display browser lifecycle and independent QR decoding', () => {
  it('pairs through the existing token flow and stores only the scoped display credential', async () => {
    const fetcher = transport(), write = vi.spyOn(Storage.prototype, 'setItem'); mount(fetcher, false);
    expect(screen.getByRole('heading', { name: 'Pair this display' })).toBeInTheDocument();
    expect(screen.getByText('Markora')).toBeInTheDocument(); expect(screen.queryByRole('img')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('One-time pairing token'), { target: { value: pairingToken } });
    fireEvent.click(screen.getByRole('button', { name: 'Pair display' })); await advance();
    expect(screen.getByRole('heading', { name: outlet.name })).toBeInTheDocument();
    expect(screen.getByText('Display paired.')).toBeInTheDocument();
    expect(write.mock.calls).toEqual([[storageKey, credential]]);
    expect(decodeRenderedQr(screen.getByRole('img', { name: 'Live attendance QR' }))).toBe(qrAt(serverStart).qr_token);
    expect(fetcher.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ pairing_token: pairingToken }));
    expect(fetcher.mock.calls[0]?.[1]?.headers).toEqual({ 'Content-Type': 'application/json' });
    for (const [url, options] of fetcher.mock.calls) {
      expect(String(url)).not.toContain(credential); expect(String(url)).not.toContain(pairingToken);
      expect(options?.cache).toBe('no-store'); expect(options?.credentials).toBe('omit'); expect(options?.referrerPolicy).toBe('no-referrer');
    }
    expect(fetcher.mock.calls[1]?.[1]?.headers).toEqual({ Authorization: 'Display ' + credential });
    expect(document.body.textContent).not.toContain(credential); expect(document.body.textContent).not.toContain(pairingToken);
  });
  it.each([
    [410, 'PAIRING_EXPIRED', 'This pairing token expired after ten minutes. Ask for a new token.'],
    [409, 'PAIRING_USED', 'This pairing token has already been used. Ask for a new token.'],
    [401, 'PAIRING_INVALID', 'This pairing token is invalid or revoked. Ask for a new token.']
  ])('shows the %s pairing error and keeps the display unpaired', async (status, code, message) => {
    const fetcher = vi.fn<typeof fetch>(async () => failure(status, code, message)); mount(fetcher, false);
    fireEvent.change(screen.getByLabelText('One-time pairing token'), { target: { value: pairingToken } });
    fireEvent.click(screen.getByRole('button', { name: 'Pair display' })); await advance();
    expect(screen.getByRole('alert')).toHaveTextContent(message); expect(screen.getByLabelText('One-time pairing token')).toHaveValue('');
    expect(localStorage.length).toBe(0); expect(screen.queryByRole('img')).not.toBeInTheDocument(); expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('does not retry an uncertain pairing response automatically', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => { throw new TypeError('Disconnected'); }); mount(fetcher, false);
    fireEvent.change(screen.getByLabelText('One-time pairing token'), { target: { value: pairingToken } });
    fireEvent.click(screen.getByRole('button', { name: 'Pair display' })); await advance(60000);
    expect(screen.getByRole('alert')).toHaveTextContent('Ask for a new token before trying again.'); expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('uses server time despite a badly wrong PC clock and keeps the CSS expiry duration fixed as the countdown changes', async () => {
    mount(transport()); await advance();
    expect(screen.getByLabelText('Server-synchronized clock')).toHaveTextContent('09:00:05');
    expect(screen.getByLabelText('Refresh countdown')).toHaveTextContent('25s');
    const expiry = document.querySelector<HTMLElement>('.display-qr-deadline')!;
    expect(expiry.style.animationDuration).toBe('25000ms'); await advance(12000);
    expect(screen.getByLabelText('Refresh countdown')).toHaveTextContent('13s'); expect(expiry.style.animationDuration).toBe('25000ms');
    expect(screen.getByLabelText('Server-synchronized clock')).toHaveTextContent('09:00:17');
  });
  it('hides the old QR at the refresh deadline before the fresh request resolves', async () => {
    const fetcher = transport(), next = pending(); fetcher.mockImplementationOnce(async () => success(qrAt(serverStart))).mockImplementationOnce(() => next.promise);
    mount(fetcher); await advance(); const old = decodeRenderedQr(screen.getByRole('img'));
    await advance(24999); expect(screen.getByRole('img')).toBeInTheDocument();
    await advance(1); expect(screen.queryByRole('img')).not.toBeInTheDocument(); expect(screen.getByRole('heading', { name: 'Refreshing QR' })).toBeInTheDocument();
    next.resolve(success(qrAt(serverStart + 25000))); await advance();
    expect(decodeRenderedQr(screen.getByRole('img'))).toBe(qrAt(serverStart + 25000).qr_token); expect(decodeRenderedQr(screen.getByRole('img'))).not.toBe(old);
  });
  it('shows an expired state after a failed refresh and renders a new QR only after a successful retry', async () => {
    const fetcher = transport(); fetcher.mockImplementationOnce(async () => success(qrAt(serverStart))).mockImplementationOnce(async () => failure(503, 'DEPENDENCY_UNAVAILABLE', 'Service unavailable.'));
    mount(fetcher); await advance(25000); expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'QR expired' })).toBeInTheDocument();
    await advance(999); expect(fetcher).toHaveBeenCalledTimes(2); await advance(1);
    expect(decodeRenderedQr(screen.getByRole('img'))).toBe(qrAt(serverStart + 26000).qr_token);
  });
  it('retries QR failures with backoff bounded at thirty seconds', async () => {
    const attempts: number[] = [], fetcher = vi.fn<typeof fetch>(async () => { attempts.push(performance.now()); throw new TypeError('Disconnected'); });
    mount(fetcher); await advance(91000);
    expect(attempts).toEqual([0, 1000, 3000, 7000, 15000, 31000, 61000, 91000]); expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
  it('hides immediately on disconnect and obtains a new QR after reconnect, ignoring a cancelled old response', async () => {
    const fetcher = transport(), abandoned = pending(), fresh = pending();
    fetcher.mockImplementationOnce(async () => success(qrAt(serverStart))).mockImplementationOnce(() => abandoned.promise).mockImplementationOnce(() => fresh.promise);
    const { controller } = mount(fetcher); await advance();
    await act(async () => { void controller.refresh(); }); online = false; fireEvent(window, new Event('offline')); await advance();
    expect(screen.queryByRole('img')).not.toBeInTheDocument(); expect(screen.getByRole('heading', { name: 'Offline' })).toBeInTheDocument();
    await advance(35000); online = true; fireEvent(window, new Event('online'));
    abandoned.resolve(success(qrAt(serverStart))); await advance(); expect(screen.queryByRole('img')).not.toBeInTheDocument();
    fresh.resolve(success(qrAt(serverStart + 35000))); await advance();
    expect(decodeRenderedQr(screen.getByRole('img'))).toBe(qrAt(serverStart + 35000).qr_token);
  });
  it('restores the credential after browser reload and waits for a fresh QR response', async () => {
    const first = mount(transport()); await advance(); first.view.unmount();
    const deferred = pending(), fetcher = vi.fn<typeof fetch>(() => deferred.promise); mount(fetcher, false);
    expect(screen.queryByRole('img')).not.toBeInTheDocument(); expect(fetcher.mock.calls[0]?.[0]).toBe('/api/v1/display/qr');
    deferred.resolve(success(qrAt(serverStart))); await advance(); expect(screen.getByRole('img')).toBeInTheDocument();
  });
  it('clears revoked credentials and requires re-pairing, including a late QR response racing a heartbeat revocation', async () => {
    const fetcher = transport();
    fetcher.mockImplementation(async input => String(input).endsWith('/heartbeat')
      ? failure(401, 'DISPLAY_REVOKED', 'Display revoked.') : success(qrAt(serverStart + performance.now())));
    mount(fetcher); await advance(300000);
    expect(screen.getByRole('heading', { name: 'Pair this display' })).toBeInTheDocument(); expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(localStorage.getItem(storageKey)).toBeNull(); expect(screen.getByRole('alert')).toHaveTextContent('new pairing token');
  });
  it('detects revocation on QR retrieval before displaying anything', async () => {
    mount(vi.fn<typeof fetch>(async () => failure(401, 'DISPLAY_REVOKED', 'Display revoked.'))); await advance();
    expect(screen.getByRole('heading', { name: 'Pair this display' })).toBeInTheDocument(); expect(localStorage.length).toBe(0);
  });
  it('sends heartbeat at approximately 300 seconds with no employee fields', async () => {
    const fetcher = transport(); mount(fetcher); await advance(299999);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/heartbeat'))).toHaveLength(0);
    await advance(1); const heartbeat = fetcher.mock.calls.find(([url]) => String(url).endsWith('/heartbeat'))!;
    expect(JSON.parse(String(heartbeat[1]?.body))).toMatchObject({ app_version: 'markora-web/' + CONTRACT_VERSION, last_qr_interval: expect.any(Number) });
    expect(heartbeat[1]?.headers).toEqual({ Authorization: 'Display ' + credential, 'Content-Type': 'application/json' });
  });
  it('hides the QR when hidden and reacquires both a fresh QR and Wake Lock when visible', async () => {
    class Lock extends EventTarget { released = false; type = 'screen'; release = vi.fn(async () => { this.released = true; this.dispatchEvent(new Event('release')); }); }
    const first = new Lock(), second = new Lock(), request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    property(navigator, 'wakeLock', { value: { request } });
    const fetcher = transport(), { controller } = mount(fetcher); await advance(); expect(controller.snapshot().wake).toBe('active');
    visible = 'hidden'; fireEvent(document, new Event('visibilitychange')); await advance();
    expect(screen.queryByRole('img')).not.toBeInTheDocument(); expect(first.release).toHaveBeenCalledTimes(1);
    await advance(35000); visible = 'visible'; fireEvent(document, new Event('visibilitychange')); await advance();
    expect(request).toHaveBeenCalledTimes(2); expect(controller.snapshot().wake).toBe('active'); expect(screen.getByRole('img')).toBeInTheDocument();
  });
  it('keeps working with denied and unsupported Wake Lock using the power-settings fallback', async () => {
    const unsupported = mount(transport()); await advance(); expect(unsupported.controller.snapshot().wake).toBe('unsupported'); unsupported.view.unmount();
    property(navigator, 'wakeLock', { value: { request: vi.fn().mockRejectedValue(new Error('Denied')) } });
    const denied = mount(transport()); await advance(); expect(denied.controller.snapshot().wake).toBe('unavailable');
    expect(screen.getByRole('img')).toBeInTheDocument(); expect(screen.getByText(/Screen Wake Lock is unavailable/)).toBeInTheDocument();
  });
  it.each(['focus', 'pageshow'])('hides and refreshes on browser %s recovery', async event => {
    const fetcher = transport(), next = pending(); fetcher.mockImplementationOnce(async () => success(qrAt(serverStart))).mockImplementationOnce(() => next.promise);
    mount(fetcher); await advance(); fireEvent(window, new Event(event)); await advance(); expect(screen.queryByRole('img')).not.toBeInTheDocument();
    next.resolve(success(qrAt(serverStart))); await advance(); expect(screen.getByRole('img')).toBeInTheDocument();
  });
  it('recovers from a PC-sleep discontinuity even if monotonic time paused and visibility stayed visible', async () => {
    const fetcher = transport(), next = pending(); fetcher.mockImplementationOnce(async () => success(qrAt(serverStart))).mockImplementationOnce(() => next.promise);
    mount(fetcher); await advance(); vi.setSystemTime(Date.now() + 120000); await advance(250);
    expect(screen.queryByRole('img')).not.toBeInTheDocument(); next.resolve(success(qrAt(serverStart + 120250))); await advance();
    expect(screen.getByLabelText('Server-synchronized clock')).toHaveTextContent('09:02:05');
  });
  it('rejects a response that arrives after its refresh deadline and rejects mismatched outlet/deadline fields', async () => {
    const stale = qrAt(Math.floor(serverStart / 30000) * 30000 + 29500), first = pending();
    mount(vi.fn<typeof fetch>(() => first.promise)); await advance(500); first.resolve(success(stale)); await advance();
    expect(screen.queryByRole('img')).not.toBeInTheDocument(); cleanup();
    mount(vi.fn<typeof fetch>(async () => success({ ...qrAt(serverStart), outlet: { ...outlet, id: displayId } }))); await advance();
    expect(screen.queryByRole('img')).not.toBeInTheDocument(); expect(screen.getByRole('alert')).toHaveTextContent('invalid QR response');
  });
  it('provides fullscreen entry/exit and a useful fallback when the browser rejects it', async () => {
    let full: Element | null = null;
    property(document, 'fullscreenElement', { get: () => full });
    const request = vi.fn(async () => { full = document.documentElement; document.dispatchEvent(new Event('fullscreenchange')); });
    property(document.documentElement, 'requestFullscreen', { value: request });
    property(document, 'exitFullscreen', { value: vi.fn(async () => { full = null; document.dispatchEvent(new Event('fullscreenchange')); }) });
    mount(transport(), false); fireEvent.click(screen.getByRole('button', { name: /Enter fullscreen/ })); await advance();
    expect(screen.getByRole('button', { name: /Exit fullscreen/ })).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: /Exit fullscreen/ })); await advance();
    request.mockRejectedValueOnce(new Error('Unsupported')); fireEvent.click(screen.getByRole('button', { name: /Enter fullscreen/ })); await advance();
    expect(screen.getByRole('alert')).toHaveTextContent('Use F11'); expect(screen.getByText(/For kiosk mode/)).toBeInTheDocument();
  });
  it('hides the QR and retries when a hanging fetch reaches the eight-second timeout', async () => {
    const fetcher = transport(); fetcher.mockImplementationOnce(async () => success(qrAt(serverStart))).mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    mount(fetcher); await advance(25000); expect(screen.queryByRole('img')).not.toBeInTheDocument();
    await advance(8000); expect(screen.getByRole('alert')).toHaveTextContent('Connection timed out');
    await advance(1000); expect(screen.getByRole('img')).toBeInTheDocument();
  });
  it('supports pairing without browser storage and explains the reload limitation', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage denied'); });
    const { controller } = mount(transport(), false); await act(async () => { await controller.pair(pairingToken); });
    expect(screen.getByRole('img')).toBeInTheDocument(); expect(screen.getByText(/This browser cannot save pairing/)).toBeInTheDocument();
  });
});
