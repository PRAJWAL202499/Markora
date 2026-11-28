import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import pg from 'pg';
import request from 'supertest';
import { tokenResultSchema, type TokenResult } from '@markora/contracts';
import { createApp } from '../../apps/api/src/app.js';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { Database } from '../../apps/api/src/db/database.js';
import { createLogger } from '../../apps/api/src/logging/logger.js';
import { REFRESH_COOKIE } from '../../apps/api/src/modules/p02-router.js';
import { provisionFirstSuperAdmin } from '../../apps/api/src/modules/auth/provision.js';
import { Security, totp } from '../../apps/api/src/security/crypto.js';

export const TEST_PASSWORD = 'Synthetic fixture passphrase 2026!';
export const TEST_REASON = 'Disposable PostgreSQL security acceptance';
export const TEST_ORIGIN = 'http://localhost:5173';
export type BrowserSession = { access: string; csrf: string; cookie: string; userId: string; channel: 'BROWSER' };
export type NativeSession = { access: string; refresh: string; userId: string; channel: 'NATIVE' };
export type TestSession = BrowserSession | NativeSession;
export async function fixture(apiBase?: string) {
  if (process.env.INTEGRATION_TEST_ONLY !== 'true' || process.env.DATABASE_MODE !== 'test') throw new Error('Use the disposable PostgreSQL harness');
  const config = loadConfig();
  const log: string[] = [], destination = new PassThrough();
  destination.on('data', bytes => log.push(String(bytes)));
  const logger = createLogger({ environment: 'test', logLevel: 'info' }, destination);
  const db = new Database(config, logger);
  const migrationPool = new pg.Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, ssl: { rejectUnauthorized: true, ca: config.databaseCa }, max: 1 });
  const migrator = await migrationPool.connect();
  const app = createApp(config, db, logger);
  const security = new Security(config.auth!);
  let mainAdmin: { session: BrowserSession; codes: string[]; seed: string } | undefined;
  const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, session?: TestSession, body?: unknown) => {
    const test = request(apiBase ?? app)[method]('/api/v1' + path);
    if (session) {
      test.set('Authorization', 'Bearer ' + session.access);
      if (session.channel === 'BROWSER') test.set('Origin', TEST_ORIGIN).set('X-CSRF-Token', session.csrf).set('Cookie', session.cookie);
    }
    if (body !== undefined) test.set('Content-Type', 'application/json').send(JSON.stringify(body));
    return test;
  };
  const browser = (response: request.Response): BrowserSession => {
    const data = tokenResultSchema.parse(response.body.data);
    if (!('csrf_token' in data)) throw new Error('Expected browser result');
    const cookies = response.headers['set-cookie'] as unknown as string[];
    return { access: data.access_token, csrf: data.csrf_token, cookie: cookies[0]!.split(';')[0]!, userId: data.user.id, channel: 'BROWSER' };
  };
  const native = (data: TokenResult): NativeSession => {
    if (!('refresh_token' in data)) throw new Error('Expected native result');
    return { access: data.access_token, refresh: data.refresh_token, userId: data.user.id, channel: 'NATIVE' };
  };
  const loginBrowser = async (login: string, factor?: { totp_code?: string; recovery_code?: string }) => browser(await call(
    'post', '/auth/login', undefined, { login, password: TEST_PASSWORD, channel: 'BROWSER', ...factor }
  ).set('Origin', TEST_ORIGIN).expect(200));
  const loginNative = async (login: string, deviceId?: string) => {
    const response = await call('post', '/auth/login', undefined, { login, password: TEST_PASSWORD, channel: 'NATIVE', ...(deviceId ? { device_id: deviceId } : {}) }).expect(200);
    return native(tokenResultSchema.parse(response.body.data));
  };
  const enroll = async (session: BrowserSession) => {
    const result = await call('post', '/auth/mfa/setup', session, {}).expect(200);
    const seed = new URL(result.body.data.provisioning_uri).searchParams.get('secret')!;
    await call('post', '/auth/mfa/confirm', session, { code: totp(seed, Math.floor(Date.now() / 30000)) }).expect(200);
    const refreshed = await call('post', '/auth/refresh', session, { channel: 'BROWSER' }).expect(200);
    return { session: browser(refreshed), codes: result.body.data.recovery_codes as string[], seed };
  };
  const superAdmin = async () => {
    if (mainAdmin) return mainAdmin;
    const id = randomUUID();
    const token = await provisionFirstSuperAdmin(migrator, { id, name: 'Synthetic Super Administrator', login: 'fixture.super' });
    await call('post', '/auth/activate', undefined, { token: token.activation_token, password: TEST_PASSWORD }).expect(200);
    mainAdmin = await enroll(await loginBrowser('fixture.super'));
    return mainAdmin;
  };
  const outlet = async (session: BrowserSession, code?: string) => {
    const id = randomUUID();
    await call('post', '/super/outlets', session, { id, code: code ?? id.slice(0, 8).toUpperCase(), name: 'Synthetic outlet', timezone: 'Asia/Kolkata', active: true }).expect(201);
    return id;
  };
  const employee = async (session: BrowserSession, outletId: string) => {
    const id = randomUUID(), login = 'employee.' + id.slice(0, 8);
    await call('post', '/admin/employees', session, { id, login, name: "Synthetic employee ' parameter", outlet_id: outletId }).expect(201);
    const token = await call('post', '/admin/employees/' + id + '/activation', session, { reason: TEST_REASON }).expect(201);
    const activated=await call('post', '/auth/activate', undefined, { token: token.body.data.activation_token, password: TEST_PASSWORD });
    if(activated.status!==200) {
      const categories=log.join('').split('\n').flatMap(line=>{try{const entry=JSON.parse(line);return entry.level>=50 && entry.err?[entry.err.code ?? entry.err.type]:[];}catch{return [];}}).filter((code:unknown):code is string=>typeof code==='string' && /^[A-Za-z0-9_]{2,40}$/.test(code));
      const code=typeof activated.body.error?.code==='string' && /^[A-Z0-9_]{2,40}$/.test(activated.body.error.code)?activated.body.error.code:'UNKNOWN_ERROR';
      throw new Error('Disposable employee activation failed: HTTP '+activated.status+' '+code+'; safe server categories: '+categories.join(','));
    }
    return { id, login, session: await loginNative(login) };
  };
  const outletAdmin = async (session: BrowserSession, outletId: string) => {
    const id = randomUUID(), login = 'admin.' + id.slice(0, 8);
    await call('post', '/super/admins', session, { id, login, name: 'Synthetic outlet administrator', role: 'OUTLET_ADMIN', outlet_id: outletId }).expect(201);
    const token = await call('post', '/super/admins/' + id + '/activation', session, { reason: TEST_REASON }).expect(201);
    await call('post', '/auth/activate', undefined, { token: token.body.data.activation_token, password: TEST_PASSWORD }).expect(200);
    return { id, login, ...await enroll(await loginBrowser(login)) };
  };
  const device = async (session: NativeSession) => {
    const id = randomUUID();
    const publicKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
    await call('post', '/me/devices', session, { id, public_key_pem: publicKey, label: 'Synthetic phone' }).expect(201);
    return { id, publicKey };
  };
  return {
    config, logger, db, migrator, app, security, call, browser, native, loginBrowser, loginNative, enroll, superAdmin, outlet, employee, outletAdmin, device,
    log, cookieName: REFRESH_COOKIE,
    async reset() {
      mainAdmin = undefined; log.length = 0;
      await migrator.query('TRUNCATE attendance_private.users, attendance_private.outlets, attendance_private.system_provisioning, attendance_private.audit_log, attendance_private.auth_rate_limits CASCADE');
    },
    async close() { await db.close(); migrator.release(); await migrationPool.end(); }
  };
}
export type Fixture = Awaited<ReturnType<typeof fixture>>;
