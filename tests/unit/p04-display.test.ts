import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import type { PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  activeOpenApi, p04Operations, pairSchema, pairResultSchema, qrResultSchema, pairingResultSchema, displayHeartbeatSchema, qrRotationResultSchema
} from '@markora/contracts';
import { generateQr, signQrToken, validateQr } from '../../apps/api/src/modules/attendance/qr.js';
import { Security } from '../../apps/api/src/security/crypto.js';
import { createLogger } from '../../apps/api/src/logging/logger.js';

const vectors = JSON.parse(await readFile(new URL('../../docs/contracts/p03-signing-fixtures.json', import.meta.url), 'utf8'));
const original = JSON.parse(await readFile(new URL('../../reference/openapi.json', import.meta.url), 'utf8'));
describe('P04 ATT2 generation and display contracts', () => {
  it('generates and verifies the existing P03 deterministic vector using the original ASCII signing bytes', async () => {
    const v = vectors.qr, secret = Buffer.from(v.secret_base64url, 'base64url');
    const independent = v.prefix + '.' + createHmac('sha256', secret).update(v.prefix, 'ascii').digest().subarray(0, 16).toString('base64url');
    expect(signQrToken(v.outlet_id, v.key_id, v.interval, secret)).toBe(v.token);
    expect(independent).toBe(v.token);
    const security = new Security({ signingKey: Buffer.alloc(32, 2), encryptionKey: Buffer.alloc(32, 3), issuer: 'https://fixture.invalid' });
    const client = { query: async () => ({ rows: [{ key_id: v.key_id, secret_encrypted: security.seal(v.secret_base64url, 'qr:' + v.outlet_id + ':' + v.key_id) }] }) } as unknown as PoolClient;
    const result = await generateQr(client, security, v.outlet_id, new Date(v.server_unix_seconds * 1000));
    expect(result).toEqual({ qr_token: v.token, server_time: new Date(v.server_unix_seconds * 1000).toISOString(),
      display_refresh_at: new Date((v.interval + 1) * 30000).toISOString(), token_valid_until: new Date((v.interval + 2) * 30000).toISOString() });
    await expect(validateQr(client, security, result.qr_token, v.outlet_id, new Date(v.server_unix_seconds * 1000))).resolves.toBeUndefined();
    expect(signQrToken(v.outlet_id, v.key_id, v.interval + 1, secret)).not.toBe(v.token);
  });
  it('fails closed on unavailable signing keys and invalid signing parameters', async () => {
    const security = new Security({ signingKey: Buffer.alloc(32, 2), encryptionKey: Buffer.alloc(32, 3), issuer: 'https://fixture.invalid' });
    const client = { query: async () => ({ rows: [] }) } as unknown as PoolClient;
    await expect(generateQr(client, security, vectors.qr.outlet_id, new Date())).rejects.toMatchObject({ code: 'QR_KEY_UNAVAILABLE' });
    for (const [outlet, kid, interval, secret] of [
      ['bad', 'k1', 1, Buffer.alloc(32)], [vectors.qr.outlet_id, 'K1', 1, Buffer.alloc(32)],
      [vectors.qr.outlet_id, 'k1', -1, Buffer.alloc(32)], [vectors.qr.outlet_id, 'k1', 1, Buffer.alloc(16)]
    ] as const) expect(() => signQrToken(outlet, kid, interval, secret)).toThrow();
  });
  it('preserves Version 2.0 display request/result fields and keeps Display authorization separate from user sessions', () => {
    const spec = activeOpenApi();
    for (const [name, schema] of [['Pair', pairSchema], ['PairResult', pairResultSchema], ['QrResult', qrResultSchema],
      ['PairingResult', pairingResultSchema], ['DisplayHeartbeat', displayHeartbeatSchema], ['QrRotationResult', qrRotationResultSchema]] as const) {
      const active = spec.components.schemas[name], historical = original.components.schemas[name];
      void schema;
      expect(active.required).toEqual(historical.required);
      expect(Object.keys(active.properties ?? {})).toEqual(Object.keys(historical.properties));
    }
    for (const operation of p04Operations) {
      const wire = spec.paths[operation.path]![operation.method] as { security: unknown; parameters?: { name: string }[] };
      expect(wire.security).toEqual(operation.path === '/display/pair' ? [] : [{ DisplayCredential: [] }]);
      expect(wire.parameters?.some(parameter => parameter.name === 'X-CSRF-Token')).not.toBe(true);
    }
    expect(JSON.stringify(spec.components.schemas.QrResult)).not.toMatch(/secret|credential|employee|location|photo|face/);
    expect(pairSchema.safeParse({ pairing_token: 'p'.repeat(43), outlet_id: vectors.qr.outlet_id }).success).toBe(false);
    expect(displayHeartbeatSchema.safeParse({ app_version: 'test', employee_id: vectors.qr.outlet_id }).success).toBe(false);
  });
  it('redacts display credentials and pairing token fields in top-level, nested and request/response logs', () => {
    const output: string[] = [], destination = new PassThrough(); destination.on('data', bytes => output.push(String(bytes)));
    const logger = createLogger({ environment: 'test', logLevel: 'info' }, destination);
    const secret = 'P04_SYNTHETIC_SECRET_CANARY';
    logger.info({ pairing_token: secret, display_token: secret, token_hash: secret, credential_hash: secret,
      data: { pairing_token: secret, display_token: secret }, req: { body: { pairing_token: secret }, headers: { authorization: secret } },
      res: { body: { data: { pairing_token: secret, display_token: secret } } } }, 'safe');
    expect(output.join('').includes(secret)).toBe(false); expect(output.join('')).toContain('[REDACTED]');
  });
});
