import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { HwEvent } from '@markora/contracts';
import { createApp } from '../../apps/api/src/app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { p03Fixture, type P03Fixture } from './p03-fixture.js';
import { TEST_REASON } from './p02-fixture.js';

let t: P03Fixture;
beforeAll(async () => { t = await p03Fixture(); });
beforeEach(async () => { await t.setup(); });
afterAll(async () => { await t.f.close(); });
const batch = async (events: HwEvent[]) => (await t.hardware('post', '/hardware/events', { events }).expect(200)).body.data.acks as { code: string; disposition: string; receipt_id: string; acknowledged: boolean; retryable: boolean }[];
const currentState = async () => (await t.f.call('get', '/me/state', t.employee.session).expect(200)).body.data;
const heartbeat = () => ({ firmware_version: 'synthetic-test-2.0', queue_depth: 9, sensor_epoch: 0, time_quality: 'SYNCED', last_sync_at: new Date().toISOString(), uptime_seconds: 100 });

describe('P03 HMAC terminal backend through real PostgreSQL', () => {
  it('serves authenticated configuration/binding map and stores heartbeat/status without secrets', async () => {
    const config = await t.hardware('get', '/hardware/config').expect(200);
    expect(config.body.data).toMatchObject({ device_id: t.terminalId, outlet_id: t.outletId, max_batch_size: 50, heartbeat_seconds: 300, offline_policy: 'REVIEW_ALL', online_capture_max_age_seconds: 15, minimum_queue_capacity: 2000 });
    const bindings = await t.hardware('get', '/hardware/bindings').expect(200);
    expect(bindings.body.data.items[0]).toMatchObject({ device_id: t.terminalId, employee_id: t.employee.id, slot: 12, sensor_epoch: 0, revision: t.binding.revision });
    const pulse = await t.hardware('post', '/hardware/heartbeat', heartbeat()).expect(200);
    expect(pulse.body.data.config_version).toBe(config.body.data.config_version);
    const row = (await t.f.migrator.query('SELECT queue_depth,time_quality,uptime_seconds,last_seen FROM attendance_private.hw_devices WHERE id=$1', [t.terminalId])).rows[0];
    expect(row).toMatchObject({ queue_depth: '9', time_quality: 'SYNCED', uptime_seconds: '100', last_seen: expect.any(Date) });
    expect(JSON.stringify(config.body) + JSON.stringify(bindings.body) + t.f.log.join('')).not.toContain(t.secret.toString('base64url'));
  });
  it('checks HMAC before nonce reservation and rejects altered raw bytes', async () => {
    const nonce = randomBytes(16).toString('hex');
    await t.hardware('post', '/hardware/heartbeat', heartbeat(), { nonce, signingSecret: Buffer.alloc(32, 99) }).expect(401);
    expect((await t.f.migrator.query('SELECT * FROM attendance_private.hw_nonces')).rowCount).toBe(0);
    await t.hardware('post', '/hardware/heartbeat', heartbeat(), { nonce }).expect(200);
  });
  it('rejects nonce reuse including after a new signature and persists transport replay defense', async () => {
    const nonce = randomBytes(16).toString('hex');
    await t.hardware('get', '/hardware/config', undefined, { nonce }).expect(200);
    const secondDb = new Database(t.f.config, t.f.logger);
    try {
      const result = await t.hardware('get', '/hardware/config', undefined, { nonce, app: createApp(t.f.config, secondDb, t.f.logger) }).expect(401);
      expect(result.body.error.code).toBe('HW_NONCE_REPLAY');
      const lifetime = (await t.f.migrator.query("SELECT expires_at > clock_timestamp()+INTERVAL '290 seconds' AS held FROM attendance_private.hw_nonces WHERE nonce=$1", [nonce])).rows[0];
      expect(lifetime.held).toBe(true);
    } finally { await secondDb.close(); }
  });
  for (const skew of [-125, 125]) it('rejects upload timestamp skew ' + skew, async () => {
    const response = await t.hardware('get', '/hardware/config', undefined, { timestamp: String(Math.floor(Date.now() / 1000) + skew) }).expect(401);
    expect(response.body.error.code).toBe('HW_TIMESTAMP_INVALID');
  });
  it('accepts the documented timestamp boundary and rejects arbitrary key/device IDs', async () => {
    await t.hardware('get', '/hardware/config', undefined, { timestamp: String(Math.floor(Date.now() / 1000) + 119) }).expect(200);
    await t.hardware('get', '/hardware/config', undefined, { key: 'unknown-key' }).expect(401);
    await t.hardware('get', '/hardware/config', undefined, { device: randomUUID() }).expect(403);
  });
  it('rejects unsigned terminal calls, query/trailing/encoded paths and nonempty GET bodies', async () => {
    await t.f.call('get', '/hardware/config').expect(401);
    await t.hardware('get', '/hardware/config?outlet_id=' + randomUUID()).expect(400);
    await t.hardware('get', '/hardware/config/').expect(404);
    await t.hardware('get', '/hardware/%63onfig').expect(404);
    await t.hardware('get', '/hardware/config', { extra: true }).expect(400);
    await t.hardware('post', '/hardware/events', { events: [] }).expect(400);
  });
  it('honors only configured rotation overlap and terminal revocation', async () => {
    const rotated = (await t.f.call('post', '/super/hardware/' + t.terminalId + '/rotate-key', (await t.f.superAdmin()).session, { reason: TEST_REASON }).expect(200)).body.data;
    await t.hardware('get', '/hardware/config').expect(200);
    await t.hardware('get', '/hardware/config', undefined, { key: rotated.key_id, signingSecret: Buffer.from(rotated.secret_base64url, 'base64url') }).expect(200);
    await t.f.migrator.query("UPDATE attendance_private.hw_keys SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE device_id=$1 AND key_id=$2", [t.terminalId, t.keyId]);
    await t.hardware('get', '/hardware/config').expect(401);
    await t.f.call('post', '/super/hardware/' + t.terminalId + '/revoke', (await t.f.superAdmin()).session, { reason: TEST_REASON }).expect(200);
    await t.hardware('get', '/hardware/config', undefined, { key: rotated.key_id, signingSecret: Buffer.from(rotated.secret_base64url, 'base64url') }).expect(403);
  });
  it('accepts online IN/OUT only with explicit challenge versions and preserves immutable capture', async () => {
    const first = await t.online(), ack = (await batch([first]))[0]!;
    expect(ack).toMatchObject({ acknowledged: true, disposition: 'ACCEPTED', code: 'ACCEPTED', state: 'IN', state_version: 1 });
    const last = await t.online(2, 'OUT');
    expect((await batch([last]))[0]).toMatchObject({ disposition: 'ACCEPTED', state: 'OUT', state_version: 2 });
    const stored = (await t.f.migrator.query('SELECT observation,canonical_payload,payload_hash FROM attendance_private.hw_events WHERE event_id=$1', [first.event_id])).rows[0];
    expect(stored.observation).toEqual(first);
    expect(stored.payload_hash).toBe(createHash('sha256').update(stored.canonical_payload).digest('hex'));
    const status = await t.hardware('get', '/hardware/events/' + first.event_id).expect(200);
    expect(status.body.data).toMatchObject({ current_disposition: 'ACCEPTED', ingestion: ack, attendance_event_id: expect.any(String), review_id: null });
  });
  it('durably acknowledges duplicate event UUID before expired challenge and current binding validation', async () => {
    const event = await t.online(), original = (await batch([event]))[0]!;
    await t.f.migrator.query("UPDATE attendance_private.attendance_challenges SET expires_at=clock_timestamp()-INTERVAL '1 hour'");
    await t.f.call('delete', '/admin/hardware/' + t.terminalId + '/bindings/12', (await t.f.superAdmin()).session, { expected_revision: t.binding.revision, reason: TEST_REASON }).expect(204);
    const reordered = Object.fromEntries(Object.entries(event).reverse()) as HwEvent;
    expect((await batch([reordered]))[0]).toEqual(original);
    expect((await t.f.migrator.query('SELECT * FROM attendance_private.attendance_events')).rowCount).toBe(1);
    expect((await batch([{ ...event, intent: 'OUT' }]))[0]).toMatchObject({ acknowledged: false, code: 'IDEMPOTENCY_CONFLICT', receipt_id: null });
    expect((await batch([{ ...event, event_id: randomUUID() }]))[0]).toMatchObject({ acknowledged: false, code: 'SEQUENCE_CONFLICT', receipt_id: null });
  });
  it('serializes concurrent duplicate event delivery across independent API pools', async () => {
    const event = await t.online(), secondDb = new Database(t.f.config, t.f.logger);
    try {
      const responses = await Promise.all([t.hardware('post', '/hardware/events', { events: [event] }), t.hardware('post', '/hardware/events', { events: [event] }, { app: createApp(t.f.config, secondDb, t.f.logger) })]);
      expect(responses.map(r => r.status)).toEqual([200, 200]);
      expect(responses[0]!.body.data.acks).toEqual(responses[1]!.body.data.acks);
      expect((await t.f.migrator.query('SELECT * FROM attendance_private.attendance_events')).rowCount).toBe(1);
    } finally { await secondDb.close(); }
  });
  it('preserves acknowledged items around an independent database failure and retries the failed item', async () => {
    const events = [t.hwEvent('OFFLINE', 1), t.hwEvent('OFFLINE', 2), t.hwEvent('OFFLINE', 3)];
    await t.f.migrator.query("CREATE FUNCTION attendance_private.p03_item_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.sequence=2 THEN RAISE EXCEPTION 'synthetic item failure'; END IF; RETURN NEW; END $$");
    await t.f.migrator.query('CREATE TRIGGER p03_item_failure BEFORE INSERT ON attendance_private.hw_events FOR EACH ROW EXECUTE FUNCTION attendance_private.p03_item_failure()');
    let acks;
    try { acks = await batch(events); }
    finally { await t.f.migrator.query('DROP TRIGGER p03_item_failure ON attendance_private.hw_events'); await t.f.migrator.query('DROP FUNCTION attendance_private.p03_item_failure()'); }
    expect(acks.map(ack => ack.acknowledged)).toEqual([true, false, true]);
    expect(acks[1]).toMatchObject({ disposition: 'UNACKNOWLEDGED', receipt_id: null, retryable: true });
    expect((await t.f.migrator.query('SELECT * FROM attendance_private.hw_events')).rowCount).toBe(2);
    const retried = await batch(events);
    expect(retried[0]).toEqual(acks[0]); expect(retried[2]).toEqual(acks[2]); expect(retried[1]!.acknowledged).toBe(true);
    expect((await t.f.migrator.query('SELECT * FROM attendance_private.review_items')).rowCount).toBe(3);
  });
  for (const mode of ['OFFLINE', 'delayed', 'future', 'UNKNOWN', 'bad-anchor'] as const) it('records ' + mode + ' observation for review without mutating live state', async () => {
    let event = mode === 'OFFLINE' ? t.hwEvent() : await t.online();
    if (mode === 'delayed') {
      // Capture must belong to a binding already established at capture time.
      await t.f.migrator.query("UPDATE attendance_private.fingerprint_bindings SET valid_from=clock_timestamp()-INTERVAL '1 hour' WHERE device_id=$1", [t.terminalId]);
      event = { ...event, time_quality: 'SYNCED', captured_at: new Date(Date.now() - 16000).toISOString(), last_sync_at: new Date(Date.now() - 20000).toISOString() };
    }
    if (mode === 'future') event = { ...event, time_quality: 'SYNCED', captured_at: new Date(Date.now() + 10000).toISOString(), last_sync_at: new Date(Date.now() - 1000).toISOString() };
    if (mode === 'UNKNOWN') event = { ...event, time_quality: 'UNKNOWN', captured_at: null, last_sync_at: null } as HwEvent;
    if (mode === 'bad-anchor') event = { ...event, last_sync_at: new Date(Date.now() + 10000).toISOString() };
    const ack = (await batch([event]))[0]!;
    expect(ack).toMatchObject({ acknowledged: true, disposition: 'REQUIRES_REVIEW', state: null, state_version: null });
    expect(await currentState()).toMatchObject({ state: 'OUT', state_version: 0, review_count: 1 });
    expect((await t.f.migrator.query('SELECT * FROM attendance_private.attendance_events')).rowCount).toBe(0);
    expect((await t.f.migrator.query('SELECT observation FROM attendance_private.hw_events')).rows[0].observation).toEqual(event);
  });
  for (const reason of ['expired', 'used', 'stale-version', 'wrong-challenge'] as const) it('persists online terminal rejection: ' + reason, async () => {
    const event = await t.online();
    if (reason === 'expired') await t.f.migrator.query("UPDATE attendance_private.attendance_challenges SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1", [(event as { challenge_id: string }).challenge_id]);
    if (reason === 'used') await t.f.migrator.query('UPDATE attendance_private.attendance_challenges SET consumed_at=clock_timestamp() WHERE id=$1', [(event as { challenge_id: string }).challenge_id]);
    if (reason === 'stale-version') await t.sendPunch(await t.punch()).expect(201);
    if (reason === 'wrong-challenge' && event.capture_mode === 'ONLINE') event.challenge_id = randomUUID();
    const ack = (await batch([event]))[0]!;
    expect(ack).toMatchObject({ acknowledged: true, disposition: 'REJECTED', code: reason === 'expired' ? 'CHALLENGE_EXPIRED' : reason === 'used' ? 'CHALLENGE_USED' : reason === 'stale-version' ? 'STATE_CONFLICT' : 'CHALLENGE_FORBIDDEN' });
    expect((await batch([event]))[0]).toEqual(ack);
  });
  it('never remaps a reused slot or epoch and rejects stale ONLINE binding while preserving OFFLINE history', async () => {
    const offline = t.hwEvent(), online = await t.online(2);
    const admin = (await t.f.superAdmin()).session;
    await t.f.call('delete', '/admin/hardware/' + t.terminalId + '/bindings/12', admin, { expected_revision: t.binding.revision, reason: TEST_REASON }).expect(204);
    const other = await t.f.employee(admin, t.outletId);
    await t.f.call('put', '/admin/hardware/' + t.terminalId + '/bindings/12', admin, { employee_id: other.id, sensor_epoch: 0, reason: TEST_REASON }).expect(200);
    const acks = await batch([offline, online]);
    expect(acks[0]).toMatchObject({ disposition: 'REQUIRES_REVIEW', code: 'STALE_BINDING_REVIEW_REQUIRED' });
    expect(acks[1]).toMatchObject({ disposition: 'REJECTED', code: 'STALE_BINDING' });
    expect((await t.f.migrator.query('SELECT suggested_employee_id FROM attendance_private.hw_events WHERE event_id=$1', [offline.event_id])).rows[0].suggested_employee_id).toBe(t.employee.id);
    const epoch = { ...t.hwEvent('OFFLINE', 3), sensor_epoch: 44, binding_revision: 0 };
    expect((await batch([epoch]))[0]).toMatchObject({ disposition: 'REQUIRES_REVIEW' });
    expect((await t.f.migrator.query('SELECT suggested_employee_id FROM attendance_private.hw_events WHERE event_id=$1', [epoch.event_id])).rows[0].suggested_employee_id).toBeNull();
    expect((await currentState()).state).toBe('OUT');
  });
  it('reviews out-of-order ONLINE capture and keeps ingestion acknowledgment stable after an append-only decision', async () => {
    const older = await t.online(1), newer = t.hwEvent('OFFLINE', 2);
    await batch([newer]);
    const ack = (await batch([older]))[0]!;
    expect(ack).toMatchObject({ disposition: 'REQUIRES_REVIEW', code: 'OUT_OF_ORDER_REVIEW_REQUIRED' });
    const status = (await t.hardware('get', '/hardware/events/' + older.event_id).expect(200)).body.data;
    await t.f.migrator.query('INSERT INTO attendance_private.hw_event_decisions (id,hw_event_id,disposition,actor_id,reason) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), ack.receipt_id, 'REJECTED', (await t.f.superAdmin()).session.userId, TEST_REASON]);
    expect((await t.hardware('get', '/hardware/events/' + older.event_id).expect(200)).body.data).toMatchObject({ ingestion: ack, current_disposition: 'REJECTED', review_id: status.review_id });
    expect((await batch([older]))[0]).toEqual(ack);
  });
  it('allows a distinct linked OFFLINE record only for the same rejected capture', async () => {
    const online = await t.online();
    if (online.capture_mode !== 'ONLINE') throw new Error();
    await t.f.migrator.query("UPDATE attendance_private.attendance_challenges SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1", [online.challenge_id]);
    expect((await batch([online]))[0]!.disposition).toBe('REJECTED');
    const { challenge_id: _challenge, expected_state_version: _version, ...capture } = online;
    void _challenge; void _version;
    const linked: HwEvent = { ...capture, event_id: randomUUID(), sequence: 2, capture_mode: 'OFFLINE', supersedes_event_id: online.event_id };
    expect((await batch([linked]))[0]!.disposition).toBe('REQUIRES_REVIEW');
    expect((await batch([{ ...linked, event_id: randomUUID(), sequence: 3, intent: 'OUT' }]))[0]).toMatchObject({ disposition: 'REJECTED', code: 'SUPERSESSION_CONFLICT' });
    expect((await currentState()).state).toBe('OUT');
  });
  it('enforces whole-batch structural/size limits before any observation commits', async () => {
    const valid = t.hwEvent();
    await t.hardware('post', '/hardware/events', { events: [valid, { ...t.hwEvent('OFFLINE', 2), fingerprint_template: 'forbidden' }] }).expect(400);
    await t.hardware('post', '/hardware/events', { events: Array.from({ length: 51 }, (_, i) => t.hwEvent('OFFLINE', i)) }).expect(400);
    const raw = JSON.stringify({ events: [valid] }).replace('"sequence":1', '"sequence":1,"sequence":1');
    await t.hardware('post', '/hardware/events', undefined, { raw }).expect(400);
    await t.hardware('post', '/hardware/events', undefined, { raw: JSON.stringify({ events: [valid] }) + ' '.repeat(256 * 1024) }).expect(413);
    expect((await t.f.migrator.query('SELECT * FROM attendance_private.hw_events')).rowCount).toBe(0);
    // The special 256 KiB allowance really accepts a structurally valid large batch body.
    const acks = (await t.hardware('post', '/hardware/events', undefined, { raw: JSON.stringify({ events: [valid] }) + ' '.repeat(70 * 1024) }).expect(200)).body.data.acks;
    expect(acks[0].acknowledged).toBe(true);
  });
  it('denies cross-terminal event access and employee/outlet authority violations', async () => {
    const event = t.hwEvent(); await batch([event]);
    const admin = (await t.f.superAdmin()).session, otherId = randomUUID();
    const other = (await t.f.call('post', '/super/hardware', admin, { id: otherId, outlet_id: t.outletId, label: 'Other scoped terminal' }).expect(201)).body.data;
    await t.hardware('get', '/hardware/events/' + event.event_id, undefined, { device: otherId, key: other.device.key_id, signingSecret: Buffer.from(other.secret_base64url, 'base64url') }).expect(404);
    await t.f.migrator.query('UPDATE attendance_private.users SET active=false WHERE id=$1', [t.employee.id]);
    const candidate = t.hwEvent('ONLINE', 2);
    await t.hardware('post', '/hardware/challenges', { event_id: candidate.event_id, slot: candidate.slot, sensor_epoch: candidate.sensor_epoch, binding_revision: candidate.binding_revision, intent: 'IN' }).expect(403);
    await t.f.migrator.query('UPDATE attendance_private.users SET active=true WHERE id=$1', [t.employee.id]);
    const foreignOutlet = await t.f.outlet(admin);
    await t.f.migrator.query('UPDATE attendance_private.outlet_memberships SET outlet_id=$2 WHERE user_id=$1', [t.employee.id, foreignOutlet]);
    await t.hardware('post', '/hardware/challenges', { event_id: candidate.event_id, slot: candidate.slot, sensor_epoch: candidate.sensor_epoch, binding_revision: candidate.binding_revision, intent: 'IN' }).expect(403);
  });
  it('enforces database immutable storage and denies Supabase API roles on every new table', async () => {
    for (const table of ['attendance_events', 'hw_events', 'hw_event_decisions', 'request_receipts']) {
      const privileges = (await t.f.db.withClient(client => client.query<{ immutable: boolean; exposed: boolean }>(
        "SELECT NOT has_table_privilege(current_user,$1,'UPDATE,DELETE,TRUNCATE') AS immutable, EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') AND has_table_privilege(rolname,$1,'SELECT,INSERT,UPDATE,DELETE')) AS exposed", ['attendance_private.' + table]))).rows[0]!;
      expect(privileges).toEqual({ immutable: true, exposed: false });
    }
    await batch([t.hwEvent()]);
    await expect(t.f.db.withClient(client => client.query("UPDATE attendance_private.hw_events SET payload_hash=$1", ['0'.repeat(64)]))).rejects.toMatchObject({ code: '42501' });
  });
});
