import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('shared A3 signing vector verifies only the exact advertised bytes', () => {
  const path = new URL('../../docs/A3_SIGNING_VECTOR.json', import.meta.url);
  const { publicKeySpkiBase64, request, expectedCanonicalSha256Hex, tamperedWorkDate } =
    JSON.parse(readFileSync(path, 'utf8'));
  const key = createPublicKey({
    key: Buffer.from(publicKeySpkiBase64, 'base64'), format: 'der', type: 'spki',
  });
  const { deviceId, requestId, action, workDate, qrToken, issuedAt, signature } = request;
  const lines = ['v1', deviceId, requestId, action, workDate, qrToken, issuedAt];
  const bytes = Buffer.from(lines.join('\n'), 'utf8');
  const signatureBytes = Buffer.from(signature, 'base64');
  const verifies = (message) => verify('sha256', message, { key, dsaEncoding: 'der' }, signatureBytes);

  assert.equal(key.asymmetricKeyType, 'ec');
  assert.equal(key.asymmetricKeyDetails.namedCurve, 'prime256v1');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedCanonicalSha256Hex);
  assert.equal(verifies(bytes), true);
  assert.equal(verifies(Buffer.from(lines.join('\r\n'), 'utf8')), false);
  assert.equal(verifies(Buffer.from(lines.join('\n') + '\n', 'utf8')), false);
  const tampered = ['v1', deviceId, requestId, action, tamperedWorkDate, qrToken, issuedAt];
  assert.equal(verifies(Buffer.from(tampered.join('\n'), 'utf8')), false);
});
