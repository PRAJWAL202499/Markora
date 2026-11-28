import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { p03Fixture, type P03Fixture } from './p03-fixture.js';
import { TEST_REASON } from './p02-fixture.js';

let t: P03Fixture;
beforeAll(async () => { t = await p03Fixture(); });
beforeEach(async () => { await t.setup(); });
afterAll(async () => { await t.f.close(); });
const state = () => t.f.call('get', '/me/state', t.employee.session).expect(200);
const counts = async () => (await t.f.migrator.query("SELECT (SELECT count(*) FROM attendance_private.attendance_events)::int AS events,(SELECT count(*) FROM attendance_private.attendance_sessions)::int AS sessions,(SELECT count(*) FROM attendance_private.request_receipts)::int AS receipts,(SELECT count(*) FROM attendance_private.attendance_outbox)::int AS outbox")).rows[0];

describe('P03 employee attendance through real PostgreSQL', () => {
  it('returns initial OUT/version 0 and bootstrap own access', async () => {
    const data = (await state()).body.data;
    expect(data).toMatchObject({ employee_id: t.employee.id, state: 'OUT', state_version: 0, projection_version: 0, open_session: null, last_event: null, review_count: 0 });
    const bootstrap = await t.f.loginNative(t.employee.login);
    await t.f.call('get', '/me/state', bootstrap).expect(200);
    await t.f.call('post', '/attendance/challenges', bootstrap, { outlet_id: t.outletId, intent: 'IN', expected_state_version: 0 }).set('X-Device-Id', t.deviceId).expect(403);
  });
  it('accepts explicit IN and OUT and closes one reviewed session using server time', async () => {
    const input = await t.punch(); input.captured_at = '2020-01-01T00:00:00Z';
    const first = await t.sendPunch(input).expect(201);
    expect(first.body.data).toMatchObject({ state: 'IN', state_version: 1, projection_version: 1 });
    expect(first.body.data.effective_at).not.toBe(input.captured_at);
    expect((await state()).body.data.open_session).toMatchObject({ ends_at: null, duration_seconds: null, review_status: 'INCOMPLETE' });
    await t.sendPunch(await t.punch('OUT', 1)).expect(201);
    expect((await state()).body.data).toMatchObject({ state: 'OUT', state_version: 2, projection_version: 2, open_session: null });
    expect(await counts()).toEqual({ events: 2, sessions: 1, receipts: 2, outbox: 2 });
    expect((await t.f.migrator.query('SELECT review_status,out_event_id,ends_at FROM attendance_private.attendance_sessions')).rows[0]).toMatchObject({ review_status: 'REVIEWED', out_event_id: expect.any(String), ends_at: expect.any(Date) });
  });
  it('rejects incorrect intent and stale challenge issuance without toggling', async () => {
    const invalid = await t.f.call('post', '/attendance/challenges', t.employee.session, { outlet_id: t.outletId, intent: 'OUT', expected_state_version: 0 }).set('X-Device-Id', t.deviceId).expect(409);
    expect(invalid.body.error).toMatchObject({ code: 'STATE_CONFLICT', details: { current_state: 'OUT', current_state_version: 0 } });
    await t.f.call('post', '/attendance/challenges', t.employee.session, { outlet_id: t.outletId, intent: 'IN', expected_state_version: 99 }).set('X-Device-Id', t.deviceId).expect(409);
    expect((await state()).body.data.state_version).toBe(0);
  });
  for (const intent of ['IN', 'OUT'] as const) it('serializes concurrent ' + intent + ' across independent API pools', async () => {
    if (intent === 'OUT') await t.sendPunch(await t.punch()).expect(201);
    const version = intent === 'IN' ? 0 : 1;
    const inputs = await Promise.all([t.punch(intent, version), t.punch(intent, version)]);
    const secondDb = new Database(t.f.config, t.f.logger);
    try {
      const secondApp = createApp(t.f.config, secondDb, t.f.logger);
      const responses = await Promise.all([t.sendPunch(inputs[0]!), t.sendPunch(inputs[1]!, { app: secondApp })]);
      expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
      expect(responses.find(r => r.status === 409)!.body.error).toMatchObject({ code: 'STATE_CONFLICT', details: { current_state: intent, current_state_version: version + 1 } });
      expect((await state()).body.data).toMatchObject({ state: intent, state_version: version + 1 });
      expect((await counts()).events).toBe(version + 1);
    } finally { await secondDb.close(); }
  });
  it('serializes simultaneous mobile and online R307 IN without a second IN or inferred OUT', async () => {
    const app = await t.punch(), hw = await t.online();
    const secondDb = new Database(t.f.config, t.f.logger);
    try {
      const results = await Promise.all([t.sendPunch(app), t.hardware('post', '/hardware/events', { events: [hw] }, { app: createApp(t.f.config, secondDb, t.f.logger) })]);
      const accepted = Number(results[0]!.status === 201) + Number(results[1]!.body.data.acks[0].disposition === 'ACCEPTED');
      expect(accepted).toBe(1);
      if (results[0]!.status !== 201) expect(results[0]!.body.error.code).toBe('STATE_CONFLICT');
      else expect(results[1]!.body.data.acks[0]).toMatchObject({ acknowledged: true, disposition: 'REJECTED', code: 'STATE_CONFLICT' });
      expect((await state()).body.data).toMatchObject({ state: 'IN', state_version: 1 });
      expect((await counts()).events).toBe(1);
    } finally { await secondDb.close(); }
  });
  it('replays original status/body/request_id after QR and challenge expiry and process restart', async () => {
    const input = await t.punch(), first = await t.sendPunch(input).expect(201);
    await t.f.migrator.query("UPDATE attendance_private.attendance_challenges SET expires_at=clock_timestamp()-INTERVAL '1 hour'");
    await t.f.migrator.query("UPDATE attendance_private.qr_keys SET is_current=false,expires_at=clock_timestamp()-INTERVAL '1 hour'");
    const secondDb = new Database(t.f.config, t.f.logger);
    try {
      const replay = await t.sendPunch(input, { app: createApp(t.f.config, secondDb, t.f.logger) }).expect(201);
      expect(replay.body).toEqual(first.body);
      expect(replay.headers['x-request-id']).not.toBe(first.headers['x-request-id']);
      expect((await counts()).events).toBe(1);
    } finally { await secondDb.close(); }
  });
  it('replays concurrent duplicate bytes once across two API pools', async () => {
    const input = await t.punch(), secondDb = new Database(t.f.config, t.f.logger);
    try {
      const responses = await Promise.all([t.sendPunch(input), t.sendPunch(input, { app: createApp(t.f.config, secondDb, t.f.logger) })]);
      expect(responses.map(r => r.status)).toEqual([201, 201]);
      expect(responses[0]!.body).toEqual(responses[1]!.body);
      expect(await counts()).toEqual({ events: 1, sessions: 1, receipts: 1, outbox: 1 });
    } finally { await secondDb.close(); }
  });
  it('recovers the exact durable result after a child process exits immediately after commit', async () => {
    const input = await t.punch(), raw = JSON.stringify(input);
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./p03-crash-worker.ts', import.meta.url))], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let errors = '';
    child.stderr.on('data', bytes => { errors += String(bytes); });
    const completed = new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    child.stdin.end(JSON.stringify({ raw, access: t.employee.session.access, device: t.deviceId, signature: t.appSignature(input, raw) }));
    expect(await completed, errors).toBe(0);
    const stored = (await t.f.migrator.query('SELECT response_json FROM attendance_private.request_receipts WHERE idem_key=$1', [input.idempotency_key])).rows[0].response_json;
    expect((await t.sendPunch(input).expect(201)).body).toEqual(stored);
    expect(await counts()).toEqual({ events: 1, sessions: 1, receipts: 1, outbox: 1 });
  });
  it('conflicts on changed bytes under an accepted key even with a valid new signature', async () => {
    const input = await t.punch(); await t.sendPunch(input).expect(201);
    const raw = JSON.stringify(input, null, 1);
    const result = await t.sendPunch(input, { raw }).expect(409);
    expect(result.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await counts()).events).toBe(1);
  });
  it('checks the signature before accepted receipt replay', async () => {
    const input = await t.punch(); await t.sendPunch(input).expect(201);
    const signature = t.appSignature(input, JSON.stringify({ ...input, intent: 'OUT' }));
    expect((await t.sendPunch(input, { signature }).expect(401)).body.error.code).toBe('SIGNATURE_INVALID');
  });
  it('rejects modified raw request bytes with the original signature', async () => {
    const input = await t.punch(), signature = t.appSignature(input, JSON.stringify(input));
    expect((await t.sendPunch(input, { raw: JSON.stringify(input, null, 1), signature }).expect(401)).body.error.code).toBe('SIGNATURE_INVALID');
    expect((await counts()).receipts).toBe(0);
  });
  it('rolls back event/session/state/audit/outbox/challenge and receipt after late database failure', async () => {
    const input = await t.punch();
    await t.f.migrator.query("CREATE FUNCTION attendance_private.p03_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic late failure'; END $$");
    await t.f.migrator.query('CREATE TRIGGER p03_failure BEFORE INSERT ON attendance_private.request_receipts FOR EACH ROW EXECUTE FUNCTION attendance_private.p03_failure()');
    try { await t.sendPunch(input).expect(500); }
    finally { await t.f.migrator.query('DROP TRIGGER p03_failure ON attendance_private.request_receipts'); await t.f.migrator.query('DROP FUNCTION attendance_private.p03_failure()'); }
    expect(await counts()).toEqual({ events: 0, sessions: 0, receipts: 0, outbox: 0 });
    expect((await state()).body.data.state_version).toBe(0);
    expect((await t.f.migrator.query('SELECT consumed_at FROM attendance_private.attendance_challenges WHERE id=$1', [input.challenge_id])).rows[0].consumed_at).toBeNull();
    expect((await t.f.migrator.query("SELECT id FROM attendance_private.audit_log WHERE action='ATTENDANCE_ACCEPTED'")).rowCount).toBe(0);
    await t.sendPunch(input).expect(201);
  });
  it('durably consumes/replays expired challenges and refuses challenge reuse under another key', async () => {
    const input = await t.punch();
    await t.f.migrator.query("UPDATE attendance_private.attendance_challenges SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1", [input.challenge_id]);
    const expired = await t.sendPunch(input).expect(410);
    expect(expired.body.error.code).toBe('CHALLENGE_EXPIRED');
    expect((await t.sendPunch(input).expect(410)).body).toEqual(expired.body);
    expect((await t.sendPunch({ ...input, idempotency_key: randomUUID() }).expect(409)).body.error.code).toBe('CHALLENGE_USED');
    expect((await counts()).events).toBe(0);
  });
  for (const field of ['nonce', 'intent', 'expected_state_version', 'outlet_id', 'device_id'] as const) it('rejects challenge binding change: ' + field, async () => {
    const input = await t.punch();
    const changed = { ...input, [field]: field === 'nonce' ? 'A'.repeat(43) : field === 'intent' ? 'OUT' : field === 'expected_state_version' ? 1 : randomUUID() };
    await t.sendPunch(changed).expect(403);
    expect((await counts()).receipts).toBe(0);
    expect((await t.f.migrator.query('SELECT consumed_at FROM attendance_private.attendance_challenges WHERE id=$1', [input.challenge_id])).rows[0].consumed_at).toBeNull();
  });
  it('does not expose or accept another employee challenge/history', async () => {
    const input = await t.punch();
    const foreign = await t.f.employee((await t.f.superAdmin()).session, t.outletId);
    const otherDevice = await t.f.device(foreign.session);
    await t.f.call('post', '/admin/devices/' + otherDevice.id + '/approve', (await t.f.superAdmin()).session, { reason: TEST_REASON, revoke_previous: false }).expect(200);
    const other = await t.f.loginNative(foreign.login, otherDevice.id);
    await t.sendPunch(input, { session: other }).expect(403);
    expect((await t.f.call('get', '/me/state', other).expect(200)).body.data.employee_id).toBe(foreign.id);
    await t.f.call('get', '/me/state?employee_id=' + t.employee.id, other).expect(400);
    await t.f.call('get', '/me/attendance?month=2026-11&employee_id=' + t.employee.id, other).expect(400);
  });
  it('enforces disabled employee and revoked device before replay', async () => {
    const input = await t.punch(); await t.sendPunch(input).expect(201);
    await t.f.migrator.query('UPDATE attendance_private.users SET active=false WHERE id=$1', [t.employee.id]);
    await t.sendPunch(input).expect(403);
    await t.f.migrator.query('UPDATE attendance_private.users SET active=true WHERE id=$1', [t.employee.id]);
    await t.f.call('post', '/admin/devices/' + t.deviceId + '/revoke', (await t.f.superAdmin()).session, { reason: TEST_REASON }).expect(200);
    await t.sendPunch(input).expect(401);
  });
  for (const [kind, expected, code] of [
    ['invalid-signature', 401, 'QR_SIGNATURE_INVALID'], ['expired', 410, 'QR_EXPIRED'], ['future', 400, 'QR_FUTURE'],
    ['wrong-outlet', 403, 'OUTLET_FORBIDDEN'], ['malformed', 400, 'QR_INVALID']
  ] as const) it('rejects QR ' + kind, async () => {
    const input = await t.punch();
    input.qr_token = kind === 'invalid-signature' ? t.qr(undefined, undefined, undefined, Buffer.alloc(32, 9)) : kind === 'expired' ? t.qr(Math.floor(Date.now() / 30000) - 2) : kind === 'future' ? t.qr(Math.floor(Date.now() / 30000) + 1) : kind === 'wrong-outlet' ? t.qr(undefined, randomUUID()) : 'ATT2.bad.token';
    expect((await t.sendPunch(input).expect(expected)).body.error.code).toBe(code);
    expect((await counts()).events).toBe(0);
  });
  it('allows the same shared QR for multiple employees', async () => {
    const qr = t.qr(), input = await t.punch(); input.qr_token = qr;
    await t.sendPunch(input).expect(201);
    const { generateKeyPairSync, sign, createHash } = await import('node:crypto');
    const other = await t.f.employee((await t.f.superAdmin()).session, t.outletId), pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), id = randomUUID();
    await t.f.call('post', '/me/devices', other.session, { id, label: 'Other synthetic phone', public_key_pem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() }).expect(201);
    await t.f.call('post', '/admin/devices/' + id + '/approve', (await t.f.superAdmin()).session, { reason: TEST_REASON, revoke_previous: false }).expect(200);
    other.session = await t.f.loginNative(other.login, id);
    const challenge = (await t.f.call('post', '/attendance/challenges', other.session, { outlet_id: t.outletId, intent: 'IN', expected_state_version: 0 }).set('X-Device-Id', id).expect(200)).body.data;
    const data = { ...input, device_id: id, idempotency_key: randomUUID(), challenge_id: challenge.challenge_id, nonce: challenge.nonce }, raw = JSON.stringify(data);
    const message = ['ATT2-APP', 'POST', '/api/v1/attendance/punches', id, data.challenge_id, data.nonce, data.idempotency_key, createHash('sha256').update(raw).digest('hex')].join('\n');
    await request(t.f.app).post('/api/v1/attendance/punches').set('Authorization', 'Bearer ' + other.session.access).set('X-Device-Id', id).set('X-Device-Signature', sign('sha256', Buffer.from(message), pair.privateKey).toString('base64url')).set('Content-Type', 'application/json').send(raw).expect(201);
    expect((await counts()).events).toBe(2);
  });
  for (const field of ['location', 'gps', 'photo', 'evidence_id', 'face_score', 'liveness_ok', 'employee_id'] as const) it('strictly rejects obsolete or client identity field ' + field, async () => {
    const input = await t.punch(); await t.sendPunch({ ...input, [field]: true }).expect(400);
    expect((await counts()).receipts).toBe(0);
  });
  it('returns bounded month history with opaque filter-bound pagination and open sessions without events', async () => {
    await t.sendPunch(await t.punch()).expect(201); await t.sendPunch(await t.punch('OUT', 1)).expect(201);
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date()).replace('/', '-');
    const requested = month.length === 7 ? month : new Date().toISOString().slice(0, 7);
    const first = await t.f.call('get', '/me/attendance?month=' + requested + '&limit=1', t.employee.session).expect(200);
    expect(first.body.data.items).toHaveLength(1); expect(first.body.data.next_cursor).toEqual(expect.any(String));
    const second = await t.f.call('get', '/me/attendance?month=' + requested + '&limit=1&cursor=' + encodeURIComponent(first.body.data.next_cursor), t.employee.session).expect(200);
    expect(second.body.data.items[0].id).not.toBe(first.body.data.items[0].id); expect(second.body.data.next_cursor).toBeNull();
    await t.f.call('get', '/me/attendance?month=2020-01&limit=1&cursor=' + encodeURIComponent(first.body.data.next_cursor), t.employee.session).expect(400);
    await t.f.call('get', '/me/attendance?month=' + requested + '&limit=201', t.employee.session).expect(400);
    await t.f.call('get', '/me/attendance?month=invalid', t.employee.session).expect(400);
    // Preserve a long open session through a later local month; no midnight OUT.
    await t.sendPunch(await t.punch('IN', 2)).expect(201);
    const future = await t.f.call('get', '/me/attendance?month=2027-01', t.employee.session).expect(200);
    expect(future.body.data.items).toHaveLength(0); expect(future.body.data.sessions[0]).toMatchObject({ ends_at: null, review_status: 'INCOMPLETE' });
    expect((await state()).body.data.state).toBe('IN');
  });
  it('keeps pagination stable while new punches append beyond the cursor snapshot', async () => {
    await t.sendPunch(await t.punch()).expect(201); await t.sendPunch(await t.punch('OUT', 1)).expect(201);
    const month = new Date().toISOString().slice(0, 7), base = '/me/attendance?month=' + month + '&limit=1';
    const first = (await t.f.call('get', base, t.employee.session).expect(200)).body.data;
    await t.sendPunch(await t.punch('IN', 2)).expect(201);
    const second = (await t.f.call('get', base + '&cursor=' + encodeURIComponent(first.next_cursor), t.employee.session).expect(200)).body.data;
    expect(second.items).toHaveLength(1); expect(second.items[0].intent).toBe('OUT'); expect(second.next_cursor).toBeNull();
    expect(first.items[0].id).not.toBe(second.items[0].id);
  });
  it('uses half-open outlet-local month boundaries and includes a crossing session on both months', async () => {
    await t.sendPunch(await t.punch()).expect(201); await t.sendPunch(await t.punch('OUT', 1)).expect(201);
    await t.f.migrator.query("UPDATE attendance_private.attendance_events SET effective_at=CASE intent WHEN 'IN' THEN '2026-10-31T18:29:59Z'::timestamptz ELSE '2026-10-31T18:30:01Z'::timestamptz END");
    await t.f.migrator.query("UPDATE attendance_private.attendance_sessions SET starts_at='2026-10-31T18:29:59Z',ends_at='2026-10-31T18:30:01Z'");
    const october = (await t.f.call('get', '/me/attendance?month=2026-10', t.employee.session).expect(200)).body.data;
    const november = (await t.f.call('get', '/me/attendance?month=2026-11', t.employee.session).expect(200)).body.data;
    expect(october.items.map((e: { intent: string }) => e.intent)).toEqual(['IN']);
    expect(november.items.map((e: { intent: string }) => e.intent)).toEqual(['OUT']);
    expect(october.sessions[0].id).toBe(november.sessions[0].id); expect(november.sessions[0].duration_seconds).toBe(2);
  });
});
