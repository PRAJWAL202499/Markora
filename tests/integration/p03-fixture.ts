import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import type { AttendancePunch, HwEvent } from '@markora/contracts';
import { fixture, TEST_REASON, type NativeSession } from './p02-fixture.js';

export async function p03Fixture(apiBase?:string) {
  const f = await fixture(apiBase);
  let employee: { id: string; login: string; session: NativeSession };
  let deviceId: string, privateKey: KeyObject, outletId: string, terminalId: string, keyId: string, secret: Buffer;
  let binding: { revision: number; sensor_epoch: number; slot: number };
  const qrSecret = Buffer.alloc(32, 42);
  const setup = async () => {
    await f.reset();
    await f.migrator.query('TRUNCATE attendance_private.attendance_outbox');
    const admin = (await f.superAdmin()).session;
    outletId = await f.outlet(admin);
    employee = await f.employee(admin, outletId);
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    privateKey = pair.privateKey; deviceId = randomUUID();
    await f.call('post', '/me/devices', employee.session, { id: deviceId, public_key_pem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(), label: 'Synthetic P03 phone' }).expect(201);
    await f.call('post', '/admin/devices/' + deviceId + '/approve', admin, { reason: TEST_REASON, revoke_previous: false }).expect(200);
    employee.session = await f.loginNative(employee.login, deviceId);
    await f.migrator.query('INSERT INTO attendance_private.qr_keys (outlet_id,key_id,secret_encrypted) VALUES ($1,$2,$3)', [outletId, 'test-k1', f.security.seal(qrSecret.toString('base64url'), 'qr:' + outletId + ':test-k1')]);
    terminalId = randomUUID();
    const provisioned = await f.call('post', '/super/hardware', admin, { id: terminalId, outlet_id: outletId, label: 'Synthetic R307 backend fixture' }).expect(201);
    keyId = provisioned.body.data.device.key_id; secret = Buffer.from(provisioned.body.data.secret_base64url, 'base64url');
    const bound = await f.call('put', '/admin/hardware/' + terminalId + '/bindings/12', admin, { employee_id: employee.id, sensor_epoch: 0, reason: TEST_REASON }).expect(200);
    binding = bound.body.data;
  };
  const qr = (interval = Math.floor(Date.now() / 30000), outlet = outletId, kid = 'test-k1', signingSecret = qrSecret) => {
    const prefix = ['ATT2', outlet, kid, interval].join('.');
    return prefix + '.' + createHmac('sha256', signingSecret).update(prefix, 'ascii').digest().subarray(0, 16).toString('base64url');
  };
  const challenge = async (intent: 'IN' | 'OUT' = 'IN', version = 0) => {
    const data = (await f.call('post', '/attendance/challenges', employee.session, {
      outlet_id: outletId, intent, expected_state_version: version
    }).set('X-Device-Id', deviceId).expect(200)).body.data;
    return { challenge_id: data.challenge_id as string, nonce: data.nonce as string };
  };
  const punch = async (intent: 'IN' | 'OUT' = 'IN', version = 0): Promise<AttendancePunch> => ({
    idempotency_key: randomUUID(), device_id: deviceId, outlet_id: outletId, ...await challenge(intent, version),
    intent, expected_state_version: version, qr_token: qr(), captured_at: new Date().toISOString()
  });
  // Independent client message implementation; do not use production signing helpers.
  const appSignature = (input: AttendancePunch, raw: string) => {
    const message = ['ATT2-APP', 'POST', '/api/v1/attendance/punches', input.device_id, input.challenge_id, input.nonce, input.idempotency_key,
      sha(raw)].join('\n');
    return sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'der' }).toString('base64url');
  };
  const sendPunch = (input: AttendancePunch, options: { raw?: string; signature?: string; app?: Express; session?: NativeSession } = {}) => {
    const raw = options.raw ?? JSON.stringify(input);
    return request(options.app ?? apiBase ?? f.app).post('/api/v1/attendance/punches').set('Authorization', 'Bearer ' + (options.session ?? employee.session).access)
      .set('X-Device-Id', deviceId).set('X-Device-Signature', options.signature ?? appSignature(input, raw)).set('Content-Type', 'application/json').send(raw);
  };
  const hwEvent = (mode: 'ONLINE' | 'OFFLINE' = 'OFFLINE', sequence = 1): HwEvent => ({
    event_id: randomUUID(), sequence, slot: binding.slot, sensor_epoch: binding.sensor_epoch, binding_revision: binding.revision,
    intent: 'IN', capture_mode: mode, captured_at: new Date().toISOString(), time_quality: 'SYNCED', last_sync_at: new Date(Date.now() - 1000).toISOString(),
    boot_id: randomUUID(), monotonic_ms: 1000, ...(mode === 'ONLINE' ? { challenge_id: randomUUID(), expected_state_version: 0 } : {})
  } as HwEvent);
  const hwHeaders = (method: string, path: string, raw = '', opts: { nonce?: string; timestamp?: string; device?: string; key?: string; signingSecret?: Buffer } = {}) => {
    const nonce = opts.nonce ?? randomBytes(16).toString('hex'), timestamp = opts.timestamp ?? String(Math.floor(Date.now() / 1000));
    const device = opts.device ?? terminalId, key = opts.key ?? keyId;
    const message = ['ATT2-HW', method.toUpperCase(), '/api/v1' + path, device, key, timestamp, nonce, sha(raw)].join('\n');
    return { 'X-HW-Device-Id': device, 'X-HW-Key-Id': key, 'X-HW-Timestamp': timestamp, 'X-HW-Nonce': nonce,
      'X-HW-Signature': createHmac('sha256', opts.signingSecret ?? secret).update(message).digest('base64url') };
  };
  const hardware = (method: 'get' | 'post', path: string, body?: unknown, options: Parameters<typeof hwHeaders>[3] & { app?: Express; raw?: string } = {}) => {
    const raw = options.raw ?? (body === undefined ? '' : JSON.stringify(body));
    const call = request(options.app ?? apiBase ?? f.app)[method]('/api/v1' + path).set(hwHeaders(method, path, raw, options));
    return body === undefined && !raw ? call : call.set('Content-Type', 'application/json').send(raw);
  };
  const online = async (sequence = 1, intent: 'IN' | 'OUT' = 'IN') => {
    const event = { ...hwEvent('ONLINE', sequence), intent };
    const response = await hardware('post', '/hardware/challenges', {
      event_id: event.event_id, slot: event.slot, sensor_epoch: event.sensor_epoch, binding_revision: event.binding_revision, intent
    }).expect(200);
    const { challenge_id, expected_state_version, server_time } = response.body.data;
    // The terminal is synchronized by the challenge response. This keeps the
    // fixture capture on the same clock as the binding and challenge timestamps.
    return { ...event, challenge_id, expected_state_version, captured_at: server_time, last_sync_at: server_time } as HwEvent;
  };
  return { f, setup, qr, challenge, punch, sendPunch, appSignature, hwEvent, hwHeaders, hardware, online,
    get employee() { return employee; }, get deviceId() { return deviceId; }, get outletId() { return outletId; }, get terminalId() { return terminalId; }, get keyId() { return keyId; }, get secret() { return secret; }, get binding() { return binding; } };
}
function sha(raw: string) { return createHash('sha256').update(raw, 'utf8').digest('hex'); }
export type P03Fixture = Awaited<ReturnType<typeof p03Fixture>>;
