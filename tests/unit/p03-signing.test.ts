import { createHash, createHmac, createPrivateKey, createPublicKey, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { attendancePunchSchema, hwEventSchema, p03Operations, activeOpenApi, heartbeatResultSchema, type AttendancePunch } from '@markora/contracts';
import { appMessage, bodyHash, canonicalJson, hardwareMessage, requireUniqueJsonKeys, verifyAppSignature, verifyHmac } from '../../apps/api/src/modules/attendance/signing.js';
import { prepareMobilePunch, prepareHardwareRequest } from '../../scripts/p03-client-example.js';
import { validateQr } from '../../apps/api/src/modules/attendance/qr.js';
import type { PoolClient } from 'pg';
import { Security } from '../../apps/api/src/security/crypto.js';

const vectors = JSON.parse(await readFile(new URL('../../docs/contracts/p03-signing-fixtures.json', import.meta.url), 'utf8'));
const original = JSON.parse(await readFile(new URL('../../reference/test-vectors.json', import.meta.url), 'utf8'));
const originalApi = JSON.parse(await readFile(new URL('../../reference/openapi.json', import.meta.url), 'utf8'));
describe('P03 exact byte-level contracts', () => {
  it('verifies both preserved original historical cryptographic fixtures', () => {
    expect(verify('sha256', Buffer.from(original.app.message_utf8), original.app.public_key_pem, Buffer.from(original.app.signature_der_base64url, 'base64url'))).toBe(true);
    expect(createHmac('sha256', Buffer.from(original.hardware.secret_base64url, 'base64url')).update(original.hardware.message_utf8).digest('base64url')).toBe(original.hardware.headers['X-HW-Signature']);
  });
  it('verifies QR-only app UTF-8/body/hash/message/DER fixture independently and with the backend', () => {
    const v = vectors.app, bytes = Buffer.from(v.body_utf8);
    expect(bytes.toString('hex')).toBe(v.body_hex); expect(bodyHash(bytes)).toBe(v.body_sha256);
    expect(Buffer.from(v.message_utf8).toString('hex')).toBe(v.message_hex);
    const input = attendancePunchSchema.parse(JSON.parse(v.body_utf8));
    expect(appMessage(input, bytes)).toBe(v.message_utf8);
    expect(v.message_utf8.endsWith('\n')).toBe(false);
    expect(verify('sha256', Buffer.from(v.message_utf8), v.public_key_pem, Buffer.from(v.signature_der_base64url, 'base64url'))).toBe(true);
    expect(() => verifyAppSignature(v.public_key_pem, input, bytes, v.signature_der_base64url)).not.toThrow();
    expect(() => verifyAppSignature(v.public_key_pem, input, Buffer.from(v.body_utf8 + ' '), v.signature_der_base64url)).toThrow();
    expect(v.body_utf8).not.toMatch(/location|gps|evidence|photo|face|liveness/);
  });
  it('exercises independent mobile and hardware integration examples', () => {
    const jwk = createPublicKey(vectors.app.public_key_pem).export({ format: 'jwk' });
    const key = createPrivateKey({ format: 'jwk', key: { ...jwk, d: Buffer.concat([Buffer.alloc(31), Buffer.from([1])]).toString('base64url') } });
    const mobile = prepareMobilePunch(vectors.app.body_utf8, key.export({ format: 'pem', type: 'pkcs8' }).toString());
    expect(mobile.message).toBe(vectors.app.message_utf8);
    expect(() => verifyAppSignature(vectors.app.public_key_pem, JSON.parse(vectors.app.body_utf8) as AttendancePunch, mobile.bytes, mobile.headers['X-Device-Signature'])).not.toThrow();
    const v = vectors.hardware, h = v.headers;
    const prepared = prepareHardwareRequest('POST', '/api/v1/hardware/heartbeat', v.body_utf8, { device_id: h['X-HW-Device-Id'], key_id: h['X-HW-Key-Id'], secret_base64url: v.secret_base64url }, Number(h['X-HW-Timestamp']), h['X-HW-Nonce']);
    expect(prepared.headers).toEqual(h); expect(prepared.message).toBe(v.message_utf8);
  });
  it('verifies hardware message, HMAC and empty GET body bytes', () => {
    const v = vectors.hardware, h = v.headers, bytes = Buffer.from(v.body_utf8);
    expect(bytes.toString('hex')).toBe(v.body_hex); expect(bodyHash(bytes)).toBe(v.body_sha256);
    const message = hardwareMessage('POST', '/api/v1/hardware/heartbeat', h['X-HW-Device-Id'], h['X-HW-Key-Id'], h['X-HW-Timestamp'], h['X-HW-Nonce'], bytes);
    expect(message).toBe(v.message_utf8); expect(Buffer.from(message).toString('hex')).toBe(v.message_hex);
    expect(() => verifyHmac(Buffer.from(v.secret_base64url, 'base64url'), message, h['X-HW-Signature'])).not.toThrow();
    expect(() => verifyHmac(Buffer.from(v.secret_base64url, 'base64url'), message + '\n', h['X-HW-Signature'])).toThrow();
    expect(bodyHash(Buffer.alloc(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
  it('rejects padding, P1363 and invalid DER formats', () => {
    const v = vectors.app, input = JSON.parse(v.body_utf8) as AttendancePunch;
    for (const signature of [v.signature_der_base64url + '=', Buffer.alloc(64).toString('base64url'), 'bad']) expect(() => verifyAppSignature(v.public_key_pem, input, Buffer.from(v.body_utf8), signature)).toThrow();
  });
  it('canonicalizes the constrained RFC8785 numeric/string domain and rejects malformed Unicode or duplicate fields', () => {
    expect(canonicalJson({ z: 1, a: 'ü\n', b: -0 })).toBe('{"a":"ü\\n","b":0,"z":1}');
    expect(canonicalJson({ a: 'ü\n', b: 0, z: 1 })).toBe(canonicalJson({ z: 1, b: -0, a: 'ü\n' }));
    expect(() => canonicalJson({ x: '\ud800' })).toThrow(); expect(() => canonicalJson({ x: Infinity })).toThrow();
    expect(() => requireUniqueJsonKeys(Buffer.from('{"events":[{"slot":1,"\\u0073lot":2}]}'))).toThrow();
    expect(() => requireUniqueJsonKeys(Buffer.from('{"events":[{"slot":1},{"slot":2}]}'))).not.toThrow();
  });
  it('validates deterministic QR boundaries, active-key expiry/revocation and the exact first 16-byte MAC', async () => {
    const v = vectors.qr;
    expect(v.token).toBe(v.prefix + '.' + createHmac('sha256', Buffer.from(v.secret_base64url, 'base64url')).update(v.prefix, 'ascii').digest().subarray(0, 16).toString('base64url'));
    const security = new Security({ signingKey: Buffer.alloc(32, 2), encryptionKey: Buffer.alloc(32, 3), issuer: 'https://fixture.invalid' });
    const encrypted = security.seal(v.secret_base64url, 'qr:' + v.outlet_id + ':' + v.key_id);
    const client = { query: async () => ({ rows: [{ secret_encrypted: encrypted }] }) } as unknown as PoolClient;
    const start = v.interval * 30000;
    await expect(validateQr(client, security, v.token, v.outlet_id, new Date(start))).resolves.toBeUndefined();
    await expect(validateQr(client, security, v.token, v.outlet_id, new Date(start + 59999))).resolves.toBeUndefined();
    await expect(validateQr(client, security, v.token, v.outlet_id, new Date(start + 60000))).rejects.toMatchObject({ code: 'QR_EXPIRED' });
    await expect(validateQr(client, security, v.token, v.outlet_id, new Date(start - 1))).rejects.toMatchObject({ code: 'QR_FUTURE' });
    const missing = { query: async () => ({ rows: [] }) } as unknown as PoolClient;
    await expect(validateQr(missing, security, v.token, v.outlet_id, new Date(start))).rejects.toMatchObject({ code: 'QR_SIGNATURE_INVALID' });
  });
  it('matches active routes/strict schemas without later-phase or removed features', () => {
    const spec = activeOpenApi();
    for (const operation of p03Operations) expect(spec.paths[operation.path]?.[operation.method]).toBeDefined();
    expect(JSON.stringify(p03Operations.map(o => spec.paths[o.path]))).not.toMatch(/location|geofenc|photo|face_score|evidence_id|liveness_ok/);
    const event = { event_id: '66666666-6666-4666-8666-666666666666', sequence: 1, slot: 12, sensor_epoch: 2, binding_revision: 4, intent: 'IN', capture_mode: 'OFFLINE', captured_at: null, time_quality: 'UNKNOWN', last_sync_at: null, boot_id: '77777777-7777-4777-8777-777777777777', monotonic_ms: 1 };
    expect(hwEventSchema.safeParse(event).success).toBe(true);
    expect(hwEventSchema.safeParse({ ...event, challenge_id: event.event_id }).success).toBe(false);
    expect(hwEventSchema.safeParse({ ...event, capture_mode: 'ONLINE' }).success).toBe(false);
    expect(createHash('sha256').update(vectors.app.body_utf8).digest('hex')).toBe(vectors.app.body_sha256);
    expect(heartbeatResultSchema.safeParse({ server_time: '2026-11-16T03:30:00Z', config_version: 1 }).success).toBe(true);
    expect(heartbeatResultSchema.safeParse({ server_time: '2026-11-16T03:30:00Z' }).success).toBe(false);
    const wire = z.toJSONSchema(heartbeatResultSchema);
    expect(wire.required).toEqual(originalApi.components.schemas.HeartbeatResult.required);
    expect(Object.keys(wire.properties ?? {})).toEqual(Object.keys(originalApi.components.schemas.HeartbeatResult.properties));
  });
});
