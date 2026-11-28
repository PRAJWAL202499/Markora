import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { decodeJwt, SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { provisionFirstSuperAdmin, recoverSuperAdmin } from '../../apps/api/src/modules/auth/provision.js';
import { BROWSER_AUDIENCE, hashToken, totp } from '../../apps/api/src/security/crypto.js';
import { fixture, type Fixture, TEST_PASSWORD, TEST_REASON, TEST_ORIGIN } from './p02-fixture.js';

let f: Fixture;
beforeAll(async () => { f = await fixture(); });
beforeEach(async () => { await f.reset(); });
afterAll(async () => { await f.close(); });
describe('operator provisioning and password lifecycle — real disposable PostgreSQL', () => {
  it('provisions exactly once, audits creation, and has no public bootstrap route', async () => {
    const id = randomUUID();
    const token = await provisionFirstSuperAdmin(f.migrator, { id, name: 'Synthetic first admin', login: 'test.first' });
    expect(token.activation_token).toHaveLength(43);
    expect((await f.migrator.query('SELECT password_hash FROM attendance_private.users WHERE id=$1', [id])).rows[0].password_hash).toBeNull();
    expect((await f.migrator.query('SELECT token_hash FROM attendance_private.password_tokens')).rows[0].token_hash).toBe(hashToken(token.activation_token));
    expect((await f.migrator.query('SELECT action FROM attendance_private.audit_log')).rows[0].action).toBe('INITIAL_SUPER_ADMIN_PROVISIONED');
    await expect(provisionFirstSuperAdmin(f.migrator, { id: randomUUID(), name: 'Synthetic other', login: 'test.other' })).rejects.toThrow('already occurred');
    await f.db.withClient(async client => {
      await expect(provisionFirstSuperAdmin(client, { id: randomUUID(), name: 'Synthetic wrong role', login: 'test.runtime' })).rejects.toThrow('migration-owner');
    });
    await f.call('post', '/auth/bootstrap-super-admin', undefined, {}).expect(404);
    expect((await f.migrator.query('SELECT id FROM attendance_private.users')).rowCount).toBe(1);
  });
  it('consumes activation once and rejects expired/revoked/unknown tokens with the same error', async () => {
    const id = randomUUID(), token = await provisionFirstSuperAdmin(f.migrator, { id, name: 'Synthetic admin', login: 'test.activation' });
    await f.call('post', '/auth/activate', undefined, { token: token.activation_token, password: TEST_PASSWORD }).expect(200);
    const reused = await f.call('post', '/auth/activate', undefined, { token: token.activation_token, password: TEST_PASSWORD }).expect(401);
    const unknown = await f.call('post', '/auth/activate', undefined, { token: randomBytes(32).toString('base64url'), password: TEST_PASSWORD }).expect(401);
    expect(reused.body.error).toEqual(unknown.body.error);
    await f.reset();
    const expired = await provisionFirstSuperAdmin(f.migrator, { id: randomUUID(), name: 'Synthetic admin', login: 'test.expired' });
    await f.migrator.query("UPDATE attendance_private.password_tokens SET issued_at=now()-INTERVAL '2 days',expires_at=now()-INTERVAL '1 day'");
    const rejected = await f.call('post', '/auth/activate', undefined, { token: expired.activation_token, password: TEST_PASSWORD }).expect(401);
    expect(rejected.body.error).toEqual(unknown.body.error);
    expect((await f.migrator.query('SELECT consumed_at FROM attendance_private.password_tokens')).rows[0].consumed_at).toBeNull();
  });
  it('issues hashed expiring password reset links, revokes old links, preserves MFA and revokes sessions on reset', async () => {
    const admin = await f.superAdmin();
    const first = await f.call('post', '/super/admins/' + admin.session.userId + '/activation', admin.session, { reason: TEST_REASON }).expect(201);
    const second = await f.call('post', '/super/admins/' + admin.session.userId + '/activation', admin.session, { reason: TEST_REASON }).expect(201);
    expect(second.body.data.purpose).toBe('RESET');
    await f.call('post', '/auth/password-reset', undefined, { token: first.body.data.activation_token, password: TEST_PASSWORD }).expect(401);
    await f.call('post', '/auth/password-reset', undefined, { token: second.body.data.activation_token, password: TEST_PASSWORD }).expect(200);
    await f.call('post', '/auth/password-reset', undefined, { token: second.body.data.activation_token, password: TEST_PASSWORD }).expect(401);
    await f.call('get', '/me', admin.session).expect(401);
    expect((await f.migrator.query('SELECT confirmed_at FROM attendance_private.admin_mfa')).rows[0].confirmed_at).not.toBeNull();
    expect((await f.migrator.query('SELECT revoked_at FROM attendance_private.auth_sessions')).rows.every(row => row.revoked_at)).toBe(true);
  });
  it('rejects expired reset tokens without changing the password or sessions', async () => {
    const admin = await f.superAdmin();
    const token = await f.call('post', '/super/admins/' + admin.session.userId + '/activation', admin.session, { reason: TEST_REASON }).expect(201);
    await f.migrator.query("UPDATE attendance_private.password_tokens SET issued_at=now()-INTERVAL '2 days',expires_at=now()-INTERVAL '1 day' WHERE token_hash=$1", [hashToken(token.body.data.activation_token)]);
    await f.call('post', '/auth/password-reset', undefined, { token: token.body.data.activation_token, password: TEST_PASSWORD }).expect(401);
    await f.call('get', '/me', admin.session).expect(200);
  });
  it('requires explicit operator recovery and revokes prior MFA, links and sessions', async () => {
    const admin = await f.superAdmin();
    const token = await recoverSuperAdmin(f.migrator, { id: admin.session.userId, reason: TEST_REASON, authorized: true });
    await f.call('get', '/me', admin.session).expect(401);
    expect((await f.migrator.query('SELECT user_id FROM attendance_private.admin_mfa')).rowCount).toBe(0);
    expect((await f.migrator.query('SELECT revoked_at FROM attendance_private.mfa_recovery_codes')).rows.every(row => row.revoked_at)).toBe(true);
    await f.call('post', '/auth/activate', undefined, { token: token.activation_token, password: TEST_PASSWORD }).expect(200);
    const bootstrap = await f.loginBrowser('fixture.super');
    await f.call('post', '/super/outlets', bootstrap, {}).expect(403);
    await expect(provisionFirstSuperAdmin(f.migrator, { id: randomUUID(), name: 'Another synthetic admin', login: 'test.another' })).rejects.toThrow('already occurred');
  });
});
describe('login and distributed throttling', () => {
  it('requires correct password and MFA, gives generic unknown/wrong/disabled admin failures, and separates channels', async () => {
    const admin = await f.superAdmin();
    await f.migrator.query('UPDATE attendance_private.admin_mfa SET last_used_step=-1');
    const valid = await f.call('post', '/auth/login', undefined, { login: 'FIXTURE.SUPER', password: TEST_PASSWORD, channel: 'BROWSER',
      totp_code: totp(admin.seed, Math.floor(Date.now() / 30000)) }).set('Origin', TEST_ORIGIN).expect(200);
    expect(valid.body.data.scope).toBe('FULL');
    const wrong = await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: 'Wrong password', channel: 'BROWSER' }).set('Origin', TEST_ORIGIN).expect(401);
    const unknown = await f.call('post', '/auth/login', undefined, { login: 'unknown.account', password: TEST_PASSWORD, channel: 'BROWSER' }).set('Origin', TEST_ORIGIN).expect(401);
    await f.migrator.query('UPDATE attendance_private.users SET active=false WHERE id=$1', [admin.session.userId]);
    const disabled = await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER', recovery_code: admin.codes[0] }).set('Origin', TEST_ORIGIN).expect(401);
    expect(wrong.body.error).toEqual(unknown.body.error);
    expect(disabled.body.error).toEqual(unknown.body.error);
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'NATIVE' }).expect(401);
  });
  it('locks after five failures and permits an expired lock to restart its failure count', async () => {
    await f.superAdmin();
    for (let i = 0; i < 5; i++) await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: 'wrong', channel: 'BROWSER' }).set('Origin', TEST_ORIGIN).expect(401);
    const row = (await f.migrator.query('SELECT failed_logins,locked_until FROM attendance_private.users')).rows[0];
    expect(row.failed_logins).toBe(5); expect(row.locked_until.getTime()).toBeGreaterThan(Date.now());
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER' }).set('Origin', TEST_ORIGIN).expect(401);
    await f.migrator.query("UPDATE attendance_private.users SET locked_until=now()-INTERVAL '1 second'");
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: 'wrong', channel: 'BROWSER' }).set('Origin', TEST_ORIGIN).expect(401);
    const unlocked = (await f.migrator.query('SELECT failed_logins,locked_until FROM attendance_private.users')).rows[0];
    expect(unlocked.failed_logins).toBe(1); expect(unlocked.locked_until).toBeNull();
  });
  it('rate limits attempts through durable hashed counters and returns Retry-After', async () => {
    for (let i = 0; i < 10; i++) await f.call('post', '/auth/login', undefined, { login: 'not.registered', password: TEST_PASSWORD, channel: 'NATIVE' }).expect(401);
    const limited = await f.call('post', '/auth/login', undefined, { login: 'not.registered', password: TEST_PASSWORD, channel: 'NATIVE' }).expect(429);
    expect(limited.headers['retry-after']).toBe('60');
    const rows = (await f.migrator.query('SELECT key_hash,attempts FROM attendance_private.auth_rate_limits')).rows;
    expect(rows.every(row => /^[0-9a-f]{64}$/.test(row.key_hash))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('not.registered');
  });
});
describe('access sessions and refresh rotation', () => {
  it('rejects invalid signatures, expiry, wrong issuer/audience and stale session authority', async () => {
    const { session } = await f.superAdmin();
    const claims = decodeJwt(session.access);
    for (const [issuer, audience, expiry, key] of [
      ['https://wrong.invalid', BROWSER_AUDIENCE, '15m', f.config.auth!.signingKey],
      [f.config.auth!.issuer, 'wrong', '15m', f.config.auth!.signingKey],
      [f.config.auth!.issuer, BROWSER_AUDIENCE, '-1s', f.config.auth!.signingKey],
      [f.config.auth!.issuer, BROWSER_AUDIENCE, '15m', randomBytes(32)]
    ] as const) {
      const invalid = await new SignJWT({ sid: claims.sid }).setSubject(session.userId).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expiry).sign(key);
      await f.call('get', '/me', { ...session, access: invalid }).expect(401);
    }
    await f.migrator.query('UPDATE attendance_private.users SET auth_version=auth_version+1 WHERE id=$1', [session.userId]);
    await f.call('get', '/me', session).expect(401);
  });
  it('rotates hashed refresh tokens once, detects reuse and durably revokes the complete family', async () => {
    const { session } = await f.superAdmin();
    const old = session.cookie.split('=')[1]!;
    const refreshed = await f.call('post', '/auth/refresh', session, { channel: 'BROWSER' }).expect(200);
    const next = f.browser(refreshed);
    expect(next.cookie).not.toBe(session.cookie);
    await f.call('get', '/me', next).expect(200);
    const token = (await f.migrator.query('SELECT * FROM attendance_private.refresh_tokens WHERE token_hash=$1', [hashToken(old)])).rows[0];
    expect(token.used_at).not.toBeNull();
    expect(JSON.stringify(token)).not.toContain(old);
    await f.call('post', '/auth/refresh', session, { channel: 'BROWSER' }).expect(401);
    await f.call('get', '/me', next).expect(401);
    await f.call('post', '/auth/refresh', next, { channel: 'BROWSER' }).expect(401);
    expect((await f.migrator.query('SELECT revoke_reason FROM attendance_private.auth_sessions')).rows[0].revoke_reason).toBe('refresh_reuse');
  });
  it('serializes refresh from two independent API pools and revokes the winner after detected reuse', async () => {
    const { session } = await f.superAdmin();
    const secondDb = new Database(f.config, f.logger);
    const secondApp = createApp(f.config, secondDb, f.logger);
    try {
      const outcomes = await Promise.all([
        f.call('post', '/auth/refresh', session, { channel: 'BROWSER' }),
        request(secondApp).post('/api/v1/auth/refresh').set('Cookie', session.cookie).set('Origin', TEST_ORIGIN).set('X-CSRF-Token', session.csrf).send({ channel: 'BROWSER' })
      ]);
      expect(outcomes.map(row => row.status).sort()).toEqual([200,401]);
      await f.call('get', '/me', f.browser(outcomes.find(row => row.status === 200)!)).expect(401);
    } finally { await secondDb.close(); }
  });
  it('does not revoke an unrelated family and rejects expired refresh tokens', async () => {
    const admin = await f.superAdmin();
    const other = await f.loginBrowser('fixture.super', { recovery_code: admin.codes[0]! });
    const refreshed = await f.call('post', '/auth/refresh', admin.session, { channel: 'BROWSER' }).expect(200);
    await f.call('post', '/auth/refresh', admin.session, { channel: 'BROWSER' }).expect(401);
    await f.call('get', '/me', other).expect(200);
    await f.migrator.query("UPDATE attendance_private.refresh_tokens SET issued_at=now()-INTERVAL '2 days',expires_at=now()-INTERVAL '1 day' WHERE token_hash=$1", [hashToken(other.cookie.split('=')[1]!)]);
    await f.call('post', '/auth/refresh', other, { channel: 'BROWSER' }).expect(401);
    await f.call('get', '/me', f.browser(refreshed)).expect(401);
  });
  it('logs out without a valid access JWT, revokes access immediately and handles expired sessions', async () => {
    const { session } = await f.superAdmin();
    await f.call('post', '/auth/logout', { ...session, access: 'expired-access' }, { channel: 'BROWSER' }).expect(204);
    await f.call('get', '/me', session).expect(401);
    const admin = await f.loginBrowser('fixture.super', { recovery_code: (await f.superAdmin()).codes[0]! });
    await f.migrator.query("UPDATE attendance_private.auth_sessions SET created_at=now()-INTERVAL '2 days',expires_at=now()-INTERVAL '1 day'");
    await f.call('get', '/me', admin).expect(401);
    await f.call('post', '/auth/refresh', admin, { channel: 'BROWSER' }).expect(401);
  });
  it('keeps native credentials out of the browser channel and logs native sessions out without an access JWT', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId);
    await request(f.app).post('/api/v1/auth/refresh').set('Origin', TEST_ORIGIN)
      .set('Cookie', f.cookieName + '=' + employee.session.refresh).set('X-CSRF-Token', admin.session.csrf).send({ channel: 'BROWSER' }).expect(401);
    await f.call('get', '/me', employee.session).expect(200);
    await f.call('post', '/auth/logout', undefined, { channel: 'NATIVE', refresh_token: employee.session.refresh }).expect(204);
    await f.call('get', '/me', employee.session).expect(401);
  });
});
describe('browser and MFA security', () => {
  it('uses host-only Secure HttpOnly Strict cookies and session-bound reload CSRF without JSON refresh tokens', async () => {
    const admin = await f.superAdmin();
    const result = await f.call('post', '/auth/refresh', admin.session, { channel: 'BROWSER' }).expect(200);
    const header = (result.headers['set-cookie'] as unknown as string[])[0]!;
    expect(header).toContain('HttpOnly'); expect(header).toContain('Secure'); expect(header).toContain('SameSite=Strict');
    expect(header).toContain('Path=/api/v1/auth'); expect(header).not.toContain('Domain=');
    expect(result.body.data.refresh_token).toBeUndefined();
    const current = f.browser(result);
    const csrf = await request(f.app).post('/api/v1/auth/csrf').set('Origin', TEST_ORIGIN).set('Cookie', current.cookie).send({ channel: 'BROWSER' }).expect(200);
    expect(csrf.body.data).toEqual({ csrf_token: current.csrf });
    await f.call('post', '/auth/refresh', current, { channel: 'BROWSER', refresh_token: 'x'.repeat(43) }).expect(400);
  });
  it('rejects missing/wrong CSRF and Origin on protected writes, refresh and logout, with exact credentialed CORS', async () => {
    const { session } = await f.superAdmin();
    await request(f.app).post('/api/v1/auth/refresh').set('Cookie', session.cookie).set('Origin', TEST_ORIGIN).send({ channel: 'BROWSER' }).expect(403);
    await f.call('post', '/auth/refresh', { ...session, csrf: 'wrong' }, { channel: 'BROWSER' }).expect(403);
    await request(f.app).post('/api/v1/auth/logout').set('Cookie', session.cookie).set('X-CSRF-Token', session.csrf).send({ channel: 'BROWSER' }).expect(403);
    await request(f.app).post('/api/v1/super/outlets').set('Authorization', 'Bearer ' + session.access).send({}).expect(403);
    await request(f.app).post('/api/v1/auth/login').send({ login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER' }).expect(403);
    const cors = await request(f.app).options('/api/v1/super/outlets').set('Origin', TEST_ORIGIN).set('Access-Control-Request-Method', 'POST').expect(204);
    expect(cors.headers['access-control-allow-origin']).toBe(TEST_ORIGIN);
    expect(cors.headers['access-control-allow-credentials']).toBe('true');
    await request(f.app).get('/api/v1/me').set('Origin', 'https://evil.invalid').set('Authorization', 'Bearer ' + session.access).expect(403);
    await f.call('get', '/me', session).expect(200);
  });
  it('does not permit password-only setup/login after confirmed MFA; confirms only current valid enrollment', async () => {
    const admin = await f.superAdmin();
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER' }).set('Origin', TEST_ORIGIN).expect(401);
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER', totp_code: '000000' }).set('Origin', TEST_ORIGIN).expect(401);
    await f.call('post', '/auth/mfa/setup', admin.session, {}).expect(409);
    const outletId = await f.outlet(admin.session);
    const id = randomUUID(), login = 'unenrolled.admin';
    await f.call('post', '/super/admins', admin.session, { id, name: 'Synthetic unconfirmed admin', login, role: 'OUTLET_ADMIN', outlet_id: outletId }).expect(201);
    const token = await f.call('post', '/super/admins/' + id + '/activation', admin.session, { reason: TEST_REASON }).expect(201);
    await f.call('post', '/auth/activate', undefined, { token: token.body.data.activation_token, password: TEST_PASSWORD }).expect(200);
    const bootstrap = await f.loginBrowser(login);
    await f.call('get', '/admin/outlets', bootstrap).expect(403);
    const setup = await f.call('post', '/auth/mfa/setup', bootstrap, {}).expect(200);
    const seed = new URL(setup.body.data.provisioning_uri).searchParams.get('secret')!;
    await f.call('post', '/auth/mfa/confirm', bootstrap, { code: totp(seed, Math.floor(Date.now() / 30000) - 3) }).expect(401);
    await f.migrator.query("UPDATE attendance_private.admin_mfa SET setup_expires_at=now()-INTERVAL '1 second' WHERE user_id=$1", [id]);
    await f.call('post', '/auth/mfa/confirm', bootstrap, { code: totp(seed, Math.floor(Date.now() / 30000)) }).expect(401);
  });
  it('consumes recovery codes once, revokes old generations and keeps secrets out of audits/logs', async () => {
    const admin = await f.superAdmin();
    const recovered = await f.loginBrowser('fixture.super', { recovery_code: admin.codes[0]! });
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER', recovery_code: admin.codes[0] }).set('Origin', TEST_ORIGIN).expect(401);
    const regenerated = await f.call('post', '/auth/mfa/recovery-codes/regenerate', recovered, { password: TEST_PASSWORD, recovery_code: admin.codes[1], reason: TEST_REASON }).expect(200);
    expect(regenerated.body.data.recovery_codes).toHaveLength(8);
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER', recovery_code: admin.codes[2] }).set('Origin', TEST_ORIGIN).expect(401);
    await f.call('post', '/auth/mfa/recovery-codes/revoke', recovered, { password: TEST_PASSWORD, recovery_code: regenerated.body.data.recovery_codes[0], reason: TEST_REASON }).expect(200);
    await f.call('post', '/auth/login', undefined, { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER', recovery_code: regenerated.body.data.recovery_codes[1] }).set('Origin', TEST_ORIGIN).expect(401);
    const records = await f.migrator.query('SELECT metadata FROM attendance_private.audit_log');
    for (const secret of [TEST_PASSWORD, admin.seed, ...admin.codes, ...regenerated.body.data.recovery_codes]) {
      expect(f.log.join('')).not.toContain(secret);
      expect(JSON.stringify(records.rows)).not.toContain(secret);
    }
    expect((await f.migrator.query("SELECT action FROM attendance_private.audit_log WHERE action='MFA_RECOVERY_USED'")).rowCount).toBeGreaterThan(0);
  });
  it('binds CSRF to its session and serializes TOTP consumption across independent API pools', async () => {
    const admin = await f.superAdmin(), otherSession = await f.loginBrowser('fixture.super', { recovery_code: admin.codes[0]! });
    await f.call('post', '/auth/refresh', { ...admin.session, csrf: otherSession.csrf }, { channel: 'BROWSER' }).expect(403);
    await f.call('get', '/me', admin.session).expect(200);
    await f.migrator.query('UPDATE attendance_private.admin_mfa SET last_used_step=-1');
    const otherDb = new Database(f.config, f.logger), otherApp = createApp(f.config, otherDb, f.logger);
    try {
      const body = { login: 'fixture.super', password: TEST_PASSWORD, channel: 'BROWSER', totp_code: totp(admin.seed, Math.floor(Date.now() / 30000)) };
      const outcomes = await Promise.all([f.call('post', '/auth/login', undefined, body).set('Origin', TEST_ORIGIN),
        request(otherApp).post('/api/v1/auth/login').set('Origin', TEST_ORIGIN).send(body)]);
      expect(outcomes.map(row => row.status).sort()).toEqual([200,401]);
      await f.call('get', '/me', f.browser(outcomes.find(row => row.status === 200)!)).expect(200);
    } finally { await otherDb.close(); }
  });
});
