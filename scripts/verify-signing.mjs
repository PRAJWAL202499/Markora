// Independent OpenSSL harness; imports no application signing code.
// All keys here come from PUBLIC, UNSAFE synthetic fixtures, never environment secrets.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const v = JSON.parse(await readFile(new URL('../docs/contracts/test-vectors.json', import.meta.url), 'utf8'));
const directory = await mkdtemp(join(tmpdir(), 'markora-public-vectors-'));
const openssl = process.env.OPENSSL_BIN || 'openssl';
function digest(bytes, secret) {
  const args = ['dgst', '-sha256', '-binary', ...(secret ? ['-mac', 'HMAC', '-macopt', 'hexkey:' + secret.toString('hex')] : [])];
  return execFileSync(openssl, args, { input: bytes, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}
try {
  const a = v.app, body = Buffer.from(a.body_utf8, 'utf8'), input = JSON.parse(a.body_utf8);
  assert.equal(body.toString('hex'), a.body_hex);
  assert.equal(digest(body).toString('hex'), a.body_sha256);
  const message = Buffer.from(['ATT2-APP', 'POST', '/api/v1/attendance/punches', input.device_id, input.challenge_id, input.nonce, input.idempotency_key, a.body_sha256].join('\n'), 'utf8');
  assert.equal(message.toString('hex'), a.message_hex);
  assert.equal(message.toString('utf8'), a.message_utf8);
  const key = join(directory, 'public.pem'), sig = join(directory, 'public-fixture.der');
  await writeFile(key, a.public_key_pem); await writeFile(sig, Buffer.from(a.signature_der_base64url, 'base64url'));
  execFileSync(openssl, ['dgst', '-sha256', '-verify', key, '-signature', sig], { input: message, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  assert.throws(() => execFileSync(openssl, ['dgst', '-sha256', '-verify', key, '-signature', sig], { input: Buffer.concat([message, Buffer.from('\n')]), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }));
  const h = v.hardware, headers = h.headers, hbytes = Buffer.from(h.body_utf8, 'utf8');
  assert.equal(hbytes.toString('hex'), h.body_hex); assert.equal(digest(hbytes).toString('hex'), h.body_sha256);
  const hm = ['ATT2-HW', 'POST', '/api/v1/hardware/heartbeat', headers['X-HW-Device-Id'], headers['X-HW-Key-Id'], headers['X-HW-Timestamp'], headers['X-HW-Nonce'], h.body_sha256].join('\n');
  assert.equal(hm, h.message_utf8); assert.equal(Buffer.from(hm).toString('hex'), h.message_hex);
  assert.equal(digest(Buffer.from(hm), Buffer.from(h.secret_base64url, 'base64url')).toString('base64url'), headers['X-HW-Signature']);
  assert.equal(digest(Buffer.alloc(0)).toString('hex'), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const q = v.qr, prefix = ['ATT2', q.outlet_id, q.key_id, Math.floor(q.server_unix_seconds / 30)].join('.');
  assert.equal(prefix, q.prefix);
  assert.equal(prefix + '.' + digest(Buffer.from(prefix, 'ascii'), Buffer.from(q.secret_base64url, 'base64url')).subarray(0, 16).toString('base64url'), q.token);
  console.log('PASS independent OpenSSL UTF-8/hash/DER/tamper/HMAC/empty-GET/ATT2 vectors; physical clients UNVERIFIED');
} finally {
  assert.ok(resolve(directory).startsWith(resolve(join(tmpdir(), 'markora-public-vectors-'))));
  await rm(directory, { recursive: true, force: true });
}
