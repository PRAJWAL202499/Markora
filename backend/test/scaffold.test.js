import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db.js';
import { verificationSender } from '../src/verification.js';

test('reads environment defaults and rejects invalid or insecure production values', () => {
  assert.deepEqual(readConfig({}), { port: 3000, webOrigin: 'http://localhost:5173', trustProxyHops: 0 });
  assert.throws(() => readConfig({ PORT: '3000abc' }), /PORT/);
  assert.throws(() => readConfig({ WEB_ORIGIN: 'https://example.test/wrong' }), /WEB_ORIGIN/);
  assert.throws(() => readConfig({ NODE_ENV: 'production' }), /HTTPS/);
  assert.throws(() => createPool('postgresql://somewhere/db?sslmode=disable'), /DATABASE_URL/);
  assert.throws(() => readConfig({ ATTENDANCE_QR_SECRET: 'too-short' }), /ATTENDANCE_QR_SECRET/);
  const key = Buffer.alloc(32, 7);
  assert.deepEqual(readConfig({ ATTENDANCE_QR_SECRET: key.toString('base64url') }).qrSecret, key);
});

test('requires complete production email configuration and binds links to the trusted web origin', async () => {
  const origin = 'https://example.test';
  assert.throws(() => verificationSender({ NODE_ENV: 'production' }, origin), /BREVO_API_KEY/);
  assert.throws(() => verificationSender({
    BREVO_API_KEY: 'fixture-key', BREVO_SENDER_EMAIL: 'sender@example.test',
    EMAIL_VERIFICATION_URL: 'https://different.example.test/verify-email',
  }, origin), /WEB_ORIGIN/);
  let calledBrevo = false;
  const localSender = verificationSender({}, 'http://localhost:5173', () => { calledBrevo = true; });
  assert.equal(await localSender('owner@example.test', 'placeholder'), false);
  assert.equal(calledBrevo, false);
});

test('returns JSON errors and allows only the configured web origin', async (t) => {
  const { webOrigin } = readConfig({});
  const server = createApp({ webOrigin }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/v1/unknown`;

  const health = await fetch(new URL('/healthz', url));
  assert.equal(health.status, 204);
  assert.equal(health.headers.get('cache-control'), 'no-store');

  const missing = await fetch(url);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'NOT_FOUND');

  const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: webOrigin } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), webOrigin);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');

  const rejected = await fetch(url, { headers: { Origin: 'https://other.test' } });
  assert.equal(rejected.status, 403);
  assert.equal(rejected.headers.get('access-control-allow-origin'), null);

  const malformed = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, 'INVALID_INPUT');
});
