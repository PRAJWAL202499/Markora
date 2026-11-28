import { z } from 'zod';
import {
  API_BASE_PATH, CONTRACT_VERSION, errorResponseSchema, requestIdSchema, pairResultSchema, qrResultSchema,
  heartbeatResultSchema, type QrResult, type OutletSummary
} from '@markora/contracts';
import { ApiError } from './api.js';

const STORAGE_KEY = 'markora.display.credential';
const INTERVAL_MS = 30000, HEARTBEAT_MS = 300000, FETCH_TIMEOUT_MS = 8000;
const pageVisible = () => document.visibilityState !== 'hidden';
type WakeState = 'unsupported' | 'requesting' | 'active' | 'unavailable';
export type DisplayState = {
  paired: boolean; pairing: boolean; status: 'setup' | 'connecting' | 'online' | 'offline' | 'expired';
  qr: QrResult | null; outlet: OutletSummary | null; now: number | null; remainingMs: number; lifetimeMs: number;
  message: string; storageAvailable: boolean; wake: WakeState;
};
export class DisplayController {
  private credential: string | null = null;
  private state: DisplayState;
  private listeners = new Set<() => void>();
  private running = false;
  private generation = 0;
  private qrRequest: AbortController | null = null;
  private pairRequest: AbortController | null = null;
  private heartbeatRequest: AbortController | null = null;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private backoff = 1000;
  private serverClock: { epoch: number; mono: number } | null = null;
  private lastTick = { mono: performance.now(), wall: Date.now() };
  private lastInterval: number | undefined;
  private wakeLock: WakeLockSentinel | null = null;
  private wakeGeneration = 0;
  constructor(private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {
    let storageAvailable = true;
    try {
      const value = localStorage.getItem(STORAGE_KEY);
      if (value && /^[A-Za-z0-9_-]{43}$/.test(value)) this.credential = value;
      else if (value) localStorage.removeItem(STORAGE_KEY);
    } catch { storageAvailable = false; }
    this.state = { paired: !!this.credential, pairing: false, status: this.credential ? 'connecting' : 'setup',
      qr: null, outlet: null, now: null, remainingMs: 0, lifetimeMs: 0, message: '', storageAvailable,
      wake: 'wakeLock' in navigator ? 'unavailable' : 'unsupported' };
  }
  snapshot = (): DisplayState => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(change: Partial<DisplayState>) { this.state = { ...this.state, ...change }; this.listeners.forEach(listener => listener()); }
  start() {
    if (this.running) return;
    this.running = true; this.lastTick = { mono: performance.now(), wall: Date.now() };
    window.addEventListener('offline', this.offline); window.addEventListener('online', this.recover);
    window.addEventListener('focus', this.recover); window.addEventListener('pageshow', this.recover);
    document.addEventListener('visibilitychange', this.visibility);
    this.ticker = setInterval(this.tick, 250);
    if (this.credential) { void this.refresh(); this.scheduleHeartbeat(); void this.acquireWakeLock(); }
  }
  stop() {
    this.running = false; this.generation++; this.wakeGeneration++;
    window.removeEventListener('offline', this.offline); window.removeEventListener('online', this.recover);
    window.removeEventListener('focus', this.recover); window.removeEventListener('pageshow', this.recover);
    document.removeEventListener('visibilitychange', this.visibility);
    clearInterval(this.ticker); this.cancelRequests(); this.clearQr(); clearTimeout(this.heartbeatTimer);
    void this.releaseWakeLock();
  }
  async pair(token: string): Promise<void> {
    if (this.state.pairing || !this.running) return;
    this.update({ pairing: true, message: '' });
    const request = new AbortController(); this.pairRequest = request;
    try {
      const result = await this.request('pair', pairResultSchema, request, { pairing_token: token });
      if (!this.running || this.pairRequest !== request) return;
      if (!/^[A-Za-z0-9_-]{43}$/.test(result.display_token)) throw new ApiError(503, 'INVALID_RESPONSE', 'The pairing response was invalid. Ask for a new token.');
      this.credential = result.display_token;
      let storageAvailable = this.state.storageAvailable;
      try { localStorage.setItem(STORAGE_KEY, result.display_token); } catch { storageAvailable = false; }
      this.update({ paired: true, pairing: false, outlet: result.outlet, storageAvailable, message: 'Display paired.' });
      this.scheduleHeartbeat(); void this.acquireWakeLock(); await this.refresh();
    } catch (error) {
      if (this.running && this.pairRequest === request) this.update({ pairing: false, message: error instanceof ApiError ? error.message : 'Pairing could not be confirmed. Ask for a new token before trying again.' });
    } finally { if (this.pairRequest === request) this.pairRequest = null; }
  }
  private clearQr() {
    clearTimeout(this.deadline); clearTimeout(this.retry); this.update({ qr: null, remainingMs: 0, lifetimeMs: 0 });
  }
  private cancelRequests() {
    this.qrRequest?.abort(); this.qrRequest = null; this.pairRequest?.abort(); this.pairRequest = null;
    this.heartbeatRequest?.abort(); this.heartbeatRequest = null;
  }
  private serverTime(): number | null {
    return this.serverClock ? this.serverClock.epoch + Math.max(0, performance.now() - this.serverClock.mono) : null;
  }
  private tick = () => {
    const mono = performance.now(), wall = Date.now();
    // Wall time only detects sleep/discontinuities conservatively. It never
    // supplies the clock, interval, expiry deadline or refresh calculation.
    const resumed = mono - this.lastTick.mono > 2000 || Math.abs((wall - this.lastTick.wall) - (mono - this.lastTick.mono)) > 2000;
    this.lastTick = { mono, wall };
    if (resumed && this.credential && pageVisible()) { this.recover(); return; }
    const now = this.serverTime(), remainingMs = this.state.qr && now !== null ? Math.max(0, Date.parse(this.state.qr.display_refresh_at) - now) : 0;
    if (this.state.qr && remainingMs <= 0) { this.recover(); return; }
    if (now !== null) this.update({ now, remainingMs });
  };
  private offline = () => {
    this.generation++; this.qrRequest?.abort(); this.qrRequest = null; this.heartbeatRequest?.abort();
    this.clearQr(); if (this.credential) this.update({ status: 'offline', message: 'Connection lost. Reconnecting will load a fresh QR.' });
  };
  private visibility = () => {
    if (document.visibilityState === 'hidden') {
      this.generation++; this.qrRequest?.abort(); this.qrRequest = null; this.clearQr();
      this.heartbeatRequest?.abort(); clearTimeout(this.heartbeatTimer); void this.releaseWakeLock();
    } else { this.recover(); this.scheduleHeartbeat(); }
  };
  private recover = () => {
    if (!this.running || !this.credential) return;
    this.clearQr(); this.backoff = 1000; void this.refresh(); void this.acquireWakeLock();
  };
  async refresh(): Promise<void> {
    if (!this.running || !this.credential) return;
    this.clearQr(); this.qrRequest?.abort();
    const generation = ++this.generation;
    if (!pageVisible()) return;
    if (!navigator.onLine) { this.update({ status: 'offline', message: 'Offline. Connect this PC to the internet.' }); return; }
    this.update({ status: 'connecting' });
    const request = new AbortController(); this.qrRequest = request;
    const started = performance.now();
    try {
      const result = await this.request('qr', qrResultSchema, request, undefined, this.credential);
      if (!this.running || generation !== this.generation || !pageVisible()) return;
      const received = performance.now(), server = Date.parse(result.server_time), interval = Number(result.qr_token.split('.')[3]);
      const refreshAt = Date.parse(result.display_refresh_at);
      // Budget the full round trip as elapsed server time. A late response
      // cannot briefly put the old interval back on screen.
      const estimatedNow = server + Math.max(0, received - started);
      if (!Number.isSafeInteger(interval) || interval !== Math.floor(server / INTERVAL_MS) || result.qr_token.split('.')[1] !== result.outlet.id ||
          (this.state.outlet && result.outlet.id !== this.state.outlet.id) || refreshAt !== (interval + 1) * INTERVAL_MS ||
          Date.parse(result.token_valid_until) !== (interval + 2) * INTERVAL_MS) throw new ApiError(503, 'INVALID_RESPONSE', 'Markora returned an invalid QR response.');
      if (estimatedNow + 100 >= refreshAt) throw new ApiError(410, 'QR_RESPONSE_EXPIRED', 'Refreshing the outlet QR…');
      this.serverClock = { epoch: estimatedNow, mono: received }; this.lastInterval = interval; this.backoff = 1000;
      const remainingMs = refreshAt - estimatedNow;
      this.update({ qr: result, outlet: result.outlet, status: 'online', now: estimatedNow, remainingMs, lifetimeMs: remainingMs,
        message: this.state.message === 'Display paired.' ? 'Display paired.' : '' });
      this.deadline = setTimeout(this.recover, remainingMs);
    } catch (error) {
      if (!this.running || generation !== this.generation) return;
      this.failed(error);
    } finally { if (this.qrRequest === request) this.qrRequest = null; }
  }
  private failed(error: unknown) {
    this.clearQr();
    if (error instanceof ApiError && (error.status === 401 || error.code === 'DISPLAY_SCOPE_FORBIDDEN')) {
      this.credential = null; this.generation++; this.cancelRequests(); clearTimeout(this.heartbeatTimer); void this.releaseWakeLock();
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* No persisted credential was accessible. */ }
      this.update({ paired: false, pairing: false, status: 'setup', outlet: null,
        message: 'Display access was revoked or is unavailable. Ask a super administrator for a new pairing token.' });
      return;
    }
    this.update({ status: error instanceof ApiError ? 'expired' : 'offline', message: error instanceof ApiError ? error.message : 'Connection unavailable. The QR stays hidden while reconnecting.' });
    if (this.running && this.credential && pageVisible() && navigator.onLine) {
      const delay = this.backoff; this.backoff = Math.min(30000, this.backoff * 2);
      this.retry = setTimeout(() => { void this.refresh(); }, delay);
    }
  }
  private scheduleHeartbeat() {
    clearTimeout(this.heartbeatTimer);
    if (this.running && this.credential && pageVisible()) this.heartbeatTimer = setTimeout(() => { void this.heartbeat(); }, HEARTBEAT_MS);
  }
  private async heartbeat() {
    if (!this.running || !this.credential || !pageVisible()) return;
    const credential = this.credential, request = new AbortController(); this.heartbeatRequest = request;
    try {
      await this.request('heartbeat', heartbeatResultSchema, request, { app_version: 'markora-web/' + CONTRACT_VERSION,
        ...(this.lastInterval === undefined ? {} : { last_qr_interval: this.lastInterval }) }, credential);
    } catch (error) { if (this.running && credential === this.credential && this.heartbeatRequest === request && pageVisible() && navigator.onLine) this.failed(error); }
    finally { if (this.heartbeatRequest === request) this.heartbeatRequest = null; this.scheduleHeartbeat(); }
  }
  private async request<T>(path: 'pair' | 'qr' | 'heartbeat', schema: z.ZodType<T>, controller: AbortController, body?: unknown, credential?: string): Promise<T> {
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, FETCH_TIMEOUT_MS);
    try {
      const response = await this.fetcher(API_BASE_PATH + '/display/' + path, { method: path === 'qr' ? 'GET' : 'POST',
        cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal,
        headers: { ...(credential ? { Authorization: 'Display ' + credential } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      const raw: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const error = errorResponseSchema.safeParse(raw);
        throw new ApiError(response.status, error.success ? error.data.error.code : 'DISPLAY_FETCH_FAILED',
          error.success ? error.data.error.message : 'The outlet QR is unavailable. Retrying…');
      }
      const result = z.strictObject({ data: schema, request_id: requestIdSchema }).safeParse(raw);
      if (!result.success) throw new ApiError(503, 'INVALID_RESPONSE', 'Markora returned an invalid display response.');
      return result.data.data;
    } catch (error) {
      if (timedOut) throw new ApiError(503, 'DISPLAY_TIMEOUT', 'Connection timed out. Waiting for a fresh QR.');
      throw error;
    } finally { clearTimeout(timeout); }
  }
  private async acquireWakeLock() {
    if (!this.running || !this.credential || !pageVisible() || this.wakeLock || this.state.wake === 'requesting') return;
    if (!('wakeLock' in navigator)) { this.update({ wake: 'unsupported' }); return; }
    const generation = ++this.wakeGeneration; this.update({ wake: 'requesting' });
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!this.running || !this.credential || !pageVisible() || generation !== this.wakeGeneration) { await lock.release(); return; }
      this.wakeLock = lock; this.update({ wake: 'active' });
      lock.addEventListener('release', () => {
        if (this.wakeLock === lock) { this.wakeLock = null; this.update({ wake: 'unavailable' }); }
      });
    } catch { if (generation === this.wakeGeneration) this.update({ wake: 'unavailable' }); }
  }
  private async releaseWakeLock() {
    this.wakeGeneration++; const lock = this.wakeLock; this.wakeLock = null;
    if (this.state.wake !== 'unsupported') this.update({ wake: 'unavailable' });
    if (lock) await lock.release().catch(() => undefined);
  }
}
