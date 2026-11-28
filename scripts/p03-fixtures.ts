// Generates unsafe SYNTHETIC TEST ONLY fixtures outside immutable reference/.
import { createHash, createHmac, createPrivateKey, createPublicKey } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { prepareHardwareRequest, prepareMobilePunch } from './p03-client-example.js';

const original = JSON.parse(await readFile(new URL('../reference/test-vectors.json', import.meta.url), 'utf8'));
const publicKey = createPublicKey(original.app.public_key_pem);
const privateKey = createPrivateKey({ key: { ...publicKey.export({ format: 'jwk' }), d: Buffer.concat([Buffer.alloc(31), Buffer.from([1])]).toString('base64url') }, format: 'jwk' });
const keyPem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const secret = original.hardware.secret_base64url as string;
const outletId = '11111111-1111-4111-8111-111111111111', serverSeconds = 1794799800;
const prefix = 'ATT2.' + outletId + '.test-k1.' + Math.floor(serverSeconds / 30);
const token = prefix + '.' + createHmac('sha256', Buffer.from(secret, 'base64url')).update(prefix, 'ascii').digest().subarray(0, 16).toString('base64url');
const body = JSON.stringify({ idempotency_key: '55555555-5555-4555-8555-555555555555', device_id: '22222222-2222-4222-8222-222222222222',
  outlet_id: outletId, challenge_id: '33333333-3333-4333-8333-333333333333', nonce: secret, intent: 'IN', expected_state_version: 0,
  qr_token: token, captured_at: '2026-11-16T03:30:00Z' });
const mobile = prepareMobilePunch(body, keyPem);
const hw = prepareHardwareRequest('POST', '/api/v1/hardware/heartbeat', original.hardware.body_utf8, {
  device_id: original.hardware.headers['X-HW-Device-Id'], key_id: 'test-k1', secret_base64url: secret
}, serverSeconds, original.hardware.headers['X-HW-Nonce']);
const encoded = (body: string, message: string) => ({ body_utf8: body, body_hex: Buffer.from(body).toString('hex'),
  body_sha256: createHash('sha256').update(body).digest('hex'), message_utf8: message, message_hex: Buffer.from(message).toString('hex') });
await writeFile(new URL('../docs/contracts/p03-signing-fixtures.json', import.meta.url), JSON.stringify({
  purpose: 'Markora contract 0.3.0 byte-level interoperability. SYNTHETIC TEST ONLY. All credentials are public/unsafe; no attendance or physical hardware evidence.',
  app: { warning: 'Unsafe public private scalar 1. Never provision.', private_scalar_hex: '01', public_key_pem: original.app.public_key_pem,
    ...encoded(body, mobile.message), signature_der_base64url: mobile.headers['X-Device-Signature'] },
  hardware: { warning: 'Unsafe public secret and expired upload time. Never provision.', secret_base64url: secret,
    ...encoded(original.hardware.body_utf8, hw.message), headers: hw.headers },
  qr: { warning: 'Test-only MAC generation; this script is not a display service.', outlet_id: outletId, key_id: 'test-k1',
    secret_base64url: secret, server_unix_seconds: serverSeconds, interval: Math.floor(serverSeconds / 30), prefix, token }
}, null, 2) + '\n');
console.log('PASS generated synthetic contract 0.3.0 signing fixtures outside reference/');
