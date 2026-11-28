import { createHash, createHmac, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { generateQr, validateQr } from '../../apps/api/src/modules/attendance/qr.js';
import { hashToken } from '../../apps/api/src/security/crypto.js';
import { MIGRATION_HEAD } from '../../apps/api/src/config/env.js';
import { TEST_REASON } from './p02-fixture.js';
import { p04Fixture, type P04Fixture } from './p04-fixture.js';

let p: P04Fixture, setup: Awaited<ReturnType<P04Fixture['setup']>>;
beforeAll(async () => { p = await p04Fixture(); });
beforeEach(async () => { setup = await p.setup(); });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await p?.f.close(); });
const reason = { reason: TEST_REASON };
describe('P04 display security and shared ATT2 — real disposable PostgreSQL', () => {
  it('applies the migration with private pairing/credential privileges and exactly ten-minute hashed tokens', async () => {
    const head = (await p.f.migrator.query('SELECT version FROM attendance_private.schema_migrations ORDER BY version DESC LIMIT 1')).rows[0].version;
    expect(head).toBe(MIGRATION_HEAD);
    const row = (await p.f.migrator.query('SELECT *,extract(epoch FROM expires_at-issued_at) AS lifetime FROM attendance_private.pairing_tokens WHERE display_id=$1', [setup.displayId])).rows[0];
    expect(Buffer.from(setup.token.pairing_token, 'base64url')).toHaveLength(32); expect(Number(row.lifetime)).toBe(600);
    expect(row.token_hash === hashToken(setup.token.pairing_token)).toBe(true); expect(JSON.stringify(row).includes(setup.token.pairing_token)).toBe(false);
    const privileges = await p.f.db.withClient(client => client.query("SELECT has_table_privilege(current_user,'attendance_private.display_credentials','SELECT,INSERT,UPDATE') AS runtime," +
      "has_table_privilege('anon','attendance_private.display_credentials','SELECT') AS anon," +
      "has_table_privilege('authenticated','attendance_private.pairing_tokens','SELECT') AS authenticated"));
    expect(privileges.rows[0]).toEqual({ runtime: true, anon: false, authenticated: false });
  });
  it('pairs successfully, issues only a display/outlet credential and never redisplays either secret in listings or logs', async () => {
    const paired = await p.pair(setup.token.pairing_token);
    expect(paired.display_id).toBe(setup.displayId); expect(paired.outlet.id).toBe(setup.outletId); expect(Buffer.from(paired.display_token, 'base64url')).toHaveLength(32);
    const row = (await p.f.migrator.query('SELECT * FROM attendance_private.display_credentials WHERE display_id=$1', [setup.displayId])).rows[0];
    expect(row.credential_hash === hashToken(paired.display_token)).toBe(true); expect(row.scopes).toEqual(['QR', 'HEARTBEAT']);
    expect(JSON.stringify(row).includes(paired.display_token)).toBe(false);
    const list = await p.f.call('get', '/super/displays', setup.admin).expect(200);
    expect(list.body.data.items[0]).toMatchObject({ status: 'ACTIVE', outlet_id: setup.outletId }); expect(list.body.data.items[0].last_seen).not.toBeNull();
    const audit = await p.f.call('get', '/super/audit', setup.admin).expect(200);
    const safe = JSON.stringify(list.body) + JSON.stringify(audit.body) + p.f.log.join('');
    expect(safe.includes(paired.display_token) || safe.includes(setup.token.pairing_token)).toBe(false);
    expect(audit.body.data.items.map((entry: { action: string }) => entry.action)).toEqual(expect.arrayContaining(['DISPLAY_REGISTERED', 'DISPLAY_PAIRING_ISSUED', 'DISPLAY_PAIRED', 'QR_KEY_CREATED']));
  });
  it('rejects expiry at the exact ten-minute deadline without consuming the token', async () => {
    await p.f.migrator.query("WITH t AS (SELECT date_trunc('milliseconds',clock_timestamp()) AS now) UPDATE attendance_private.pairing_tokens SET issued_at=t.now-INTERVAL '10 minutes',expires_at=t.now FROM t WHERE display_id=$1", [setup.displayId]);
    const result = await p.f.call('post', '/display/pair', undefined, { pairing_token: setup.token.pairing_token }).expect(410);
    expect(result.body.error.code).toBe('PAIRING_EXPIRED');
    expect((await p.f.migrator.query('SELECT consumed_at FROM attendance_private.pairing_tokens WHERE display_id=$1', [setup.displayId])).rows[0].consumed_at).toBeNull();
  });
  it('rejects token reuse and unknown tokens', async () => {
    await p.pair(setup.token.pairing_token);
    const reused = await p.f.call('post', '/display/pair', undefined, { pairing_token: setup.token.pairing_token }).expect(409);
    expect(reused.body.error.code).toBe('PAIRING_USED');
    const unknown = await p.f.call('post', '/display/pair', undefined, { pairing_token: 'x'.repeat(43) }).expect(401);
    expect(unknown.body.error.code).toBe('PAIRING_INVALID');
  });
  it('consumes pairing atomically across two independent API pools', async () => {
    const db = new Database(p.f.config, p.f.logger), second = createApp(p.f.config, db, p.f.logger);
    try {
      const results = await Promise.all([request(p.f.app), request(second)].map(app => app.post('/api/v1/display/pair').send({ pairing_token: setup.token.pairing_token })));
      expect(results.map(result => result.status).sort()).toEqual([200, 409]);
      expect(Number((await p.f.migrator.query('SELECT count(*) FROM attendance_private.display_credentials WHERE display_id=$1', [setup.displayId])).rows[0].count)).toBe(1);
    } finally { await db.close(); }
  });
  it('rolls back token consumption if credential issuance cannot commit', async () => {
    await p.f.migrator.query('REVOKE INSERT ON attendance_private.display_credentials FROM markora_runtime');
    try { await p.f.call('post', '/display/pair', undefined, { pairing_token: setup.token.pairing_token }).expect(500); }
    finally { await p.f.migrator.query('GRANT INSERT ON attendance_private.display_credentials TO markora_runtime'); }
    expect((await p.f.migrator.query('SELECT consumed_at FROM attendance_private.pairing_tokens WHERE display_id=$1', [setup.displayId])).rows[0].consumed_at).toBeNull();
    await p.pair(setup.token.pairing_token);
  });
  it('rejects wrong display/outlet overrides and enforces the database association', async () => {
    const otherOutlet = await p.f.outlet(setup.admin), otherDisplay = await p.register(setup.admin, otherOutlet);
    for (const fields of [{ outlet_id: otherOutlet }, { display_id: otherDisplay }]) {
      await p.f.call('post', '/display/pair', undefined, { pairing_token: setup.token.pairing_token, ...fields }).expect(400);
    }
    const paired = await p.pair(setup.token.pairing_token);
    await p.f.call('get', '/display/qr?outlet_id=' + otherOutlet).set('Authorization', 'Display ' + paired.display_token).expect(400);
    await p.f.call('get', '/display/qr?display_id=' + otherDisplay).set('Authorization', 'Display ' + paired.display_token).expect(400);
    expect((await p.qr(paired.display_token)).outlet.id).toBe(setup.outletId);
    await expect(p.f.migrator.query('UPDATE attendance_private.display_credentials SET outlet_id=$2 WHERE display_id=$1', [setup.displayId, otherOutlet])).rejects.toMatchObject({ code: '23503' });
  });
  it('restricts the credential to its display QR and heartbeat, excluding admin, employee and hardware operations', async () => {
    const paired = await p.pair(setup.token.pairing_token), header = 'Display ' + paired.display_token;
    await p.f.call('get', '/super/displays').set('Authorization', header).expect(401);
    await p.f.call('get', '/me/state').set('Authorization', header).expect(401);
    await p.f.call('post', '/attendance/challenges', undefined, { outlet_id: setup.outletId, intent: 'IN', expected_state_version: 0 }).set('Authorization', header).expect(401);
    await p.f.call('get', '/hardware/config').set('Authorization', header).expect(401);
    await p.f.call('get', '/display/qr', setup.admin).expect(401);
    await p.f.call('get', '/display/qr').set('Authorization', 'Bearer ' + paired.display_token).expect(401);
    await p.f.migrator.query("UPDATE attendance_private.display_credentials SET scopes=ARRAY['HEARTBEAT'] WHERE display_id=$1", [setup.displayId]);
    await p.f.call('get', '/display/qr').set('Authorization', header).expect(403);
    await p.f.call('post', '/display/heartbeat', undefined, { app_version: 'fixture' }).set('Authorization', header).expect(200);
  });
  it('revokes active credentials and outstanding pairing tokens, then supports re-pairing the same display', async () => {
    const first = await p.pair(setup.token.pairing_token);
    await p.f.call('post', '/super/displays/' + setup.displayId + '/revoke', setup.admin, reason).expect(200);
    await p.f.call('get', '/display/qr').set('Authorization', 'Display ' + first.display_token).expect(401);
    await p.f.call('post', '/display/heartbeat', undefined, { app_version: 'fixture' }).set('Authorization', 'Display ' + first.display_token).expect(401);
    const next = await p.issue(setup.admin, setup.displayId), second = await p.pair(next.pairing_token);
    expect(second.display_id).toBe(first.display_id); expect(second.display_token === first.display_token).toBe(false);
    expect((await p.qr(second.display_token)).outlet.id).toBe(setup.outletId);
    const pending = await p.issue(setup.admin, setup.displayId);
    await p.f.call('post', '/super/displays/' + setup.displayId + '/revoke', setup.admin, reason).expect(200);
    await p.f.call('post', '/display/pair', undefined, { pairing_token: pending.pairing_token }).expect(401);
  });
  it('generating a replacement token immediately revokes the previous credential and supersedes earlier unused tokens', async () => {
    const old = setup.token.pairing_token, fresh = await p.issue(setup.admin, setup.displayId);
    await p.f.call('post', '/display/pair', undefined, { pairing_token: old }).expect(401);
    const paired = await p.pair(fresh.pairing_token); await p.issue(setup.admin, setup.displayId);
    await p.f.call('get', '/display/qr').set('Authorization', 'Display ' + paired.display_token).expect(401);
    expect((await p.f.migrator.query('SELECT status FROM attendance_private.displays WHERE id=$1', [setup.displayId])).rows[0].status).toBe('UNPAIRED');
  });
  it('requires a current MFA super administrator with Origin/CSRF for pairing and rotation', async () => {
    const outletAdmin = await p.f.outletAdmin(setup.admin, setup.outletId);
    await p.f.call('post', '/super/displays/' + setup.displayId + '/pairing', outletAdmin.session, reason).expect(403);
    await p.f.call('post', '/super/outlets/' + setup.outletId + '/rotate-qr-key', outletAdmin.session, reason).expect(403);
    await request(p.f.app).post('/api/v1/super/displays/' + setup.displayId + '/pairing').set('Authorization', 'Bearer ' + setup.admin.access).send(reason).expect(403);
    await request(p.f.app).post('/api/v1/super/outlets/' + setup.outletId + '/rotate-qr-key').set('Authorization', 'Bearer ' + setup.admin.access).send(reason).expect(403);
  });
  it('fails closed when the associated outlet becomes inactive', async () => {
    const paired = await p.pair(setup.token.pairing_token);
    await p.f.call('patch', '/super/outlets/' + setup.outletId, setup.admin, { policy_version: 0, active: false, reason: TEST_REASON }).expect(200);
    await p.f.call('get', '/display/qr').set('Authorization', 'Display ' + paired.display_token).expect(403);
    await p.f.call('post', '/display/heartbeat', undefined, { app_version: 'fixture' }).set('Authorization', 'Display ' + paired.display_token).expect(403);
    await p.f.call('post', '/super/displays/' + setup.displayId + '/pairing', setup.admin, reason).expect(409);
  });
  it('produces the exact ATT2 MAC and server-time deadlines without exposing signing secrets', async () => {
    const paired = await p.pair(setup.token.pairing_token), result = await p.qr(paired.display_token), parts = result.qr_token.split('.');
    expect(parts).toHaveLength(5); expect(parts[0]).toBe('ATT2'); expect(parts[1]).toBe(setup.outletId);
    const server = Date.parse(result.server_time), interval = Math.floor(server / 30000); expect(Number(parts[3])).toBe(interval);
    expect(Date.parse(result.display_refresh_at)).toBe((interval + 1) * 30000); expect(Date.parse(result.token_valid_until)).toBe((interval + 2) * 30000);
    const row = (await p.f.migrator.query('SELECT secret_encrypted FROM attendance_private.qr_keys WHERE outlet_id=$1 AND key_id=$2', [setup.outletId, parts[2]])).rows[0];
    const secret = p.f.security.unseal(row.secret_encrypted, 'qr:' + setup.outletId + ':' + parts[2]);
    expect(parts[4]).toBe(createHmac('sha256', Buffer.from(secret, 'base64url')).update(parts.slice(0, 4).join('.'), 'ascii').digest().subarray(0, 16).toString('base64url'));
    expect(JSON.stringify(result).includes(secret) || JSON.stringify(result).includes(row.secret_encrypted)).toBe(false);
    await p.f.db.withClient(client => validateQr(client, p.f.security, result.qr_token, setup.outletId, new Date(server)));
  });
  it('accepts current/previous intervals and rejects future, expired, wrong-outlet and forged MAC tokens through the existing verifier', async () => {
    const paired = await p.pair(setup.token.pairing_token), result = await p.qr(paired.display_token), [tag, outletId, kid, intervalText] = result.qr_token.split('.'), interval = Number(intervalText), now = new Date(result.server_time);
    const encrypted = (await p.f.migrator.query('SELECT secret_encrypted FROM attendance_private.qr_keys WHERE outlet_id=$1 AND key_id=$2', [outletId, kid])).rows[0].secret_encrypted;
    const secret = Buffer.from(p.f.security.unseal(encrypted, 'qr:' + outletId + ':' + kid), 'base64url');
    const token = (i: number) => { const prefix = [tag, outletId, kid, i].join('.'); return prefix + '.' + createHmac('sha256', secret).update(prefix, 'ascii').digest().subarray(0, 16).toString('base64url'); };
    await p.f.db.withClient(async client => {
      for (const i of [interval, interval - 1]) await expect(validateQr(client, p.f.security, token(i), setup.outletId, now)).resolves.toBeUndefined();
      await expect(validateQr(client, p.f.security, token(interval + 1), setup.outletId, now)).rejects.toMatchObject({ code: 'QR_FUTURE' });
      await expect(validateQr(client, p.f.security, token(interval - 2), setup.outletId, now)).rejects.toMatchObject({ code: 'QR_EXPIRED' });
      await expect(validateQr(client, p.f.security, result.qr_token, randomUUID(), now)).rejects.toMatchObject({ code: 'OUTLET_FORBIDDEN' });
      await expect(validateQr(client, p.f.security, token(interval).slice(0, -22) + 'A'.repeat(22), setup.outletId, now)).rejects.toMatchObject({ code: 'QR_SIGNATURE_INVALID' });
    });
  });
  it('rotates at the next interval, preserves one shared current QR, bounds old-key acceptance and audits the rotation', async () => {
    const paired = await p.pair(setup.token.pairing_token), initial = await p.qr(paired.display_token), oldKid = initial.qr_token.split('.')[2];
    const rotated = (await p.f.call('post', '/super/outlets/' + setup.outletId + '/rotate-qr-key', setup.admin, reason).expect(200)).body.data;
    const keys = (await p.f.migrator.query('SELECT key_id,issued_at,expires_at,is_current FROM attendance_private.qr_keys WHERE outlet_id=$1', [setup.outletId])).rows;
    const next = keys.find(row => row.key_id === rotated.key_id)!, old = keys.find(row => row.key_id === oldKid)!;
    expect(next.is_current).toBe(true); expect(old.is_current).toBe(false); expect(old.expires_at.toISOString()).toBe(rotated.previous_key_expires_at);
    expect(old.expires_at.getTime() - next.issued_at.getTime()).toBe(30000);
    await p.f.db.withClient(async client => {
      const before = await generateQr(client, p.f.security, setup.outletId, new Date(next.issued_at.getTime() - 1));
      const after = await generateQr(client, p.f.security, setup.outletId, next.issued_at);
      expect(before.qr_token.split('.')[2]).toBe(oldKid); expect(after.qr_token.split('.')[2]).toBe(rotated.key_id);
      await expect(validateQr(client, p.f.security, before.qr_token, setup.outletId, new Date(old.expires_at.getTime() - 1))).resolves.toBeUndefined();
      await expect(validateQr(client, p.f.security, before.qr_token, setup.outletId, old.expires_at)).rejects.toMatchObject({ code: 'QR_SIGNATURE_INVALID' });
      await expect(validateQr(client, p.f.security, after.qr_token, setup.outletId, next.issued_at)).resolves.toBeUndefined();
    });
    expect((await p.f.migrator.query("SELECT count(*) FROM attendance_private.audit_log WHERE action='QR_KEY_ROTATED' AND outlet_id=$1", [setup.outletId])).rows[0].count).toBe('1');
    expect(Object.keys(rotated).sort()).toEqual(['key_id', 'outlet_id', 'previous_key_expires_at']);
  });
  it('repeated rotation retires the superseded pending key and does not affect another outlet', async () => {
    const otherOutlet = await p.f.outlet(setup.admin);
    const first = (await p.f.call('post', '/super/outlets/' + setup.outletId + '/rotate-qr-key', setup.admin, reason).expect(200)).body.data;
    const second = (await p.f.call('post', '/super/outlets/' + setup.outletId + '/rotate-qr-key', setup.admin, reason).expect(200)).body.data;
    const row = (await p.f.migrator.query('SELECT revoked_at,is_current FROM attendance_private.qr_keys WHERE outlet_id=$1 AND key_id=$2', [setup.outletId, first.key_id])).rows[0];
    expect(row.revoked_at).not.toBeNull(); expect(row.is_current).toBe(false);
    const current = (await p.f.migrator.query('SELECT key_id,issued_at FROM attendance_private.qr_keys WHERE outlet_id=$1 AND is_current', [setup.outletId])).rows[0];
    expect(current.key_id).toBe(second.key_id);
    const generated = await p.f.db.withClient(client => generateQr(client, p.f.security, setup.outletId, current.issued_at)); expect(generated.qr_token.split('.')[2]).toBe(second.key_id);
    expect((await p.f.migrator.query('SELECT expires_at,is_current FROM attendance_private.qr_keys WHERE outlet_id=$1', [otherOutlet])).rows[0]).toEqual({ expires_at: null, is_current: true });
  });
  it('updates last-seen on QR retrieval and persists heartbeat version/interval/audit information', async () => {
    const paired = await p.pair(setup.token.pairing_token); await p.f.migrator.query("UPDATE attendance_private.displays SET last_seen=now()-INTERVAL '1 day' WHERE id=$1", [setup.displayId]);
    const qr = await p.qr(paired.display_token);
    const seen = (await p.f.migrator.query('SELECT last_seen FROM attendance_private.displays WHERE id=$1', [setup.displayId])).rows[0].last_seen;
    expect(seen.toISOString()).toBe(qr.server_time);
    const heartbeat = await p.f.call('post', '/display/heartbeat', undefined, { app_version: 'markora-web/0.4.0', last_qr_interval: Number(qr.qr_token.split('.')[3]) }).set('Authorization', 'Display ' + paired.display_token).expect(200);
    expect(heartbeat.body.data).toMatchObject({ config_version: 2, server_time: expect.any(String) });
    const row = (await p.f.migrator.query('SELECT status,last_seen,last_heartbeat,app_version,last_qr_interval FROM attendance_private.displays WHERE id=$1', [setup.displayId])).rows[0];
    expect(row.status).toBe('ACTIVE'); expect(row.last_seen.toISOString()).toBe(heartbeat.body.data.server_time); expect(row.last_heartbeat).toEqual(row.last_seen); expect(row.app_version).toBe('markora-web/0.4.0');
    expect((await p.f.migrator.query("SELECT count(*) FROM attendance_private.audit_log WHERE action='DISPLAY_HEARTBEAT' AND target_id=$1", [setup.displayId])).rows[0].count).toBe('1');
  });
  it('rate limits copied credentials across API pools, records bounded abnormal-use audit, and sends no-store on success/errors', async () => {
    const paired = await p.pair(setup.token.pairing_token), fixed = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(fixed);
    const db = new Database(p.f.config, p.f.logger), second = createApp(p.f.config, db, p.f.logger);
    try {
      for (let i = 0; i < 14; i++) {
        const response = await request(i % 2 ? second : p.f.app).get('/api/v1/display/qr').set('Authorization', 'Display ' + paired.display_token).expect(i < 12 ? 200 : 429);
        expect(response.headers['cache-control']).toBe('no-store');
      }
      expect((await p.f.migrator.query("SELECT count(*) FROM attendance_private.audit_log WHERE action='DISPLAY_RATE_LIMITED' AND target_id=$1", [setup.displayId])).rows[0].count).toBe('1');
      const invalid = await p.f.call('post', '/display/pair', undefined, { pairing_token: 'x'.repeat(43) }).expect(401); expect(invalid.headers['cache-control']).toBe('no-store');
      expect(p.f.log.join('').includes(paired.display_token) || p.f.log.join('').includes(setup.token.pairing_token)).toBe(false);
    } finally { await db.close(); }
  });
  it('applies public pairing IP limits even when every supplied token differs', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    for (let i = 0; i < 31; i++) {
      await p.f.call('post', '/display/pair', undefined, { pairing_token: i.toString().padStart(43, 'x') }).expect(i < 30 ? 401 : 429);
    }
  });
  it('provisions an initial key for an existing outlet without recreating registration or rotating a paired outlet key', async () => {
    await p.f.migrator.query('DELETE FROM attendance_private.qr_keys WHERE outlet_id=$1', [setup.outletId]);
    const token = await p.issue(setup.admin, setup.displayId), paired = await p.pair(token.pairing_token), first = await p.qr(paired.display_token);
    const secondDisplay = await p.register(setup.admin, setup.outletId), secondToken = await p.issue(setup.admin, secondDisplay), second = await p.pair(secondToken.pairing_token);
    const shared = await p.qr(second.display_token);
    expect(shared.qr_token.split('.')[2]).toBe(first.qr_token.split('.')[2]);
    expect((await p.f.migrator.query('SELECT count(*) FROM attendance_private.qr_keys WHERE outlet_id=$1', [setup.outletId])).rows[0].count).toBe('1');
  });
  it('allows three independently authenticated employees to submit the exact same QR without consuming or regenerating it', async () => {
    const employees = [];
    for (let i = 0; i < 3; i++) {
      const employee = await p.f.employee(setup.admin, setup.outletId), keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), deviceId = randomUUID();
      await p.f.call('post', '/me/devices', employee.session, { id: deviceId, label: 'Synthetic P04 scan fixture', public_key_pem: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString() }).expect(201);
      await p.f.call('post', '/admin/devices/' + deviceId + '/approve', setup.admin, { reason: TEST_REASON, revoke_previous: false }).expect(200);
      employees.push({ ...employee, session: await p.f.loginNative(employee.login, deviceId), deviceId, privateKey: keys.privateKey });
    }
    const paired = await p.pair(setup.token.pairing_token), shared = await p.qr(paired.display_token);
    const results = await Promise.all(employees.map(async employee => {
      const challenge = (await p.f.call('post', '/attendance/challenges', employee.session, { outlet_id: setup.outletId, intent: 'IN', expected_state_version: 0 }).set('X-Device-Id', employee.deviceId).expect(200)).body.data;
      const input = { idempotency_key: randomUUID(), device_id: employee.deviceId, outlet_id: setup.outletId, challenge_id: challenge.challenge_id, nonce: challenge.nonce, intent: 'IN', expected_state_version: 0, qr_token: shared.qr_token, captured_at: new Date().toISOString() };
      const raw = JSON.stringify(input), message = ['ATT2-APP', 'POST', '/api/v1/attendance/punches', employee.deviceId, challenge.challenge_id, challenge.nonce, input.idempotency_key, createHash('sha256').update(raw, 'utf8').digest('hex')].join('\n');
      const signature = sign('sha256', Buffer.from(message), { key: employee.privateKey, dsaEncoding: 'der' }).toString('base64url');
      return (await p.f.call('post', '/attendance/punches', employee.session).set('X-Device-Id', employee.deviceId).set('X-Device-Signature', signature).set('Content-Type', 'application/json').send(raw).expect(201)).body.data;
    }));
    expect(new Set(results.map(result => result.event_id)).size).toBe(3); expect(results.every(result => result.state === 'IN')).toBe(true);
    const stillShared = await p.f.db.withClient(client => generateQr(client, p.f.security, setup.outletId, new Date(shared.server_time)));
    expect(stillShared.qr_token).toBe(shared.qr_token); expect((await p.f.migrator.query('SELECT count(*) FROM attendance_private.qr_keys WHERE outlet_id=$1', [setup.outletId])).rows[0].count).toBe('1');
    expect((await p.f.migrator.query('SELECT count(DISTINCT employee_id) FROM attendance_private.attendance_challenges WHERE consumed_at IS NOT NULL')).rows[0].count).toBe('3');
  });
});
