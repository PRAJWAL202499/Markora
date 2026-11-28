import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { SignJWT, decodeJwt } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_SECONDS, BROWSER_AUDIENCE, Security, base32, decodeBase32, equalHash,
  hashPassword, hashToken, totp, validatePublicKey, verifyPassword, verifyTotp
} from '../../apps/api/src/security/crypto.js';
import { createLogger } from '../../apps/api/src/logging/logger.js';
import { ConfigurationError, loadConfig } from '../../apps/api/src/config/env.js';
import { Pagination } from '../../apps/api/src/http/pagination.js';
import { authenticationIp } from '../../apps/api/src/http/middleware.js';
import type { Request } from 'express';
import { activeOpenApi, loginSchema, p02Operations, p03Operations, p0506Operations, p07Operations, refreshSchema, setPasswordSchema } from '@markora/contracts';

const authConfig = { signingKey: randomBytes(32), encryptionKey: randomBytes(32), issuer: 'https://markora.test.invalid' };
const security = new Security(authConfig);
const userId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
describe('P02 cryptographic foundations', () => {
  it('uses salted Argon2id at the documented cost and rejects a wrong password', async () => {
    const hash = await hashPassword('Synthetic test passphrase only!');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(await verifyPassword(hash, 'Synthetic test passphrase only!')).toBe(true);
    expect(await verifyPassword(hash, 'Wrong passphrase')).toBe(false);
    expect(await hashPassword('Synthetic test passphrase only!')).not.toBe(hash);
    expect(hash).not.toContain('Synthetic');
  });
  it.each([
    [59, '287082'], [1111111109, '081804'], [1111111111, '050471'],
    [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']
  ])('matches the independent RFC 6238 SHA1 vector at %i (six digit suffix)', (seconds, code) => {
    const seed = base32(Buffer.from('12345678901234567890'));
    expect(seed).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(decodeBase32(seed).toString()).toBe('12345678901234567890');
    expect(totp(seed, Math.floor(Number(seconds) / 30))).toBe(code);
  });
  it('bounds TOTP skew to one step and prevents replay of accepted steps', () => {
    const seed = base32(randomBytes(20)), now = 1700000000000, step = Math.floor(now / 30000);
    expect(verifyTotp(seed, totp(seed, step), step - 1, now)).toBe(step);
    expect(verifyTotp(seed, totp(seed, step), step, now)).toBeNull();
    expect(verifyTotp(seed, totp(seed, step - 2), -1, now)).toBeNull();
    expect(verifyTotp(seed, 'invalid', -1, now)).toBeNull();
  });
  it('encrypts with fresh AES-GCM nonces and authenticates record context', () => {
    const first = security.seal('SYNTHETIC_MFA_SECRET', 'mfa:' + userId);
    const second = security.seal('SYNTHETIC_MFA_SECRET', 'mfa:' + userId);
    expect(first).not.toBe(second);
    expect(first).not.toContain('SYNTHETIC_MFA_SECRET');
    expect(security.unseal(first, 'mfa:' + userId)).toBe('SYNTHETIC_MFA_SECRET');
    expect(() => security.unseal(first, 'mfa:' + sessionId)).toThrow();
    const parts = first.split('.'); parts[3] = Buffer.from('changed ciphertext').toString('base64url');
    expect(() => security.unseal(parts.join('.'), 'mfa:' + userId)).toThrow();
    expect(() => new Security({ ...authConfig, encryptionKey: randomBytes(32) }).unseal(first, 'mfa:' + userId)).toThrow();
  });
  it('issues minimal 15-minute HS256 claims and verifies issuer and browser audience', async () => {
    const token = await security.issueAccess(userId, sessionId, 'BROWSER');
    const claims = decodeJwt(token);
    expect(Object.keys(claims).sort()).toEqual(['aud','exp','iat','iss','sid','sub']);
    expect(Number(claims.exp) - Number(claims.iat)).toBe(ACCESS_SECONDS);
    expect(await security.verifyAccess(token)).toEqual({ userId, sessionId, channel: 'BROWSER' });
    for (const options of [
      { issuer: 'https://wrong.invalid', audience: BROWSER_AUDIENCE, expiration: '15m', algorithm: 'HS256' },
      { issuer: authConfig.issuer, audience: 'wrong-audience', expiration: '15m', algorithm: 'HS256' },
      { issuer: authConfig.issuer, audience: BROWSER_AUDIENCE, expiration: '-1s', algorithm: 'HS256' },
      { issuer: authConfig.issuer, audience: BROWSER_AUDIENCE, expiration: '16m', algorithm: 'HS256' },
      { issuer: authConfig.issuer, audience: BROWSER_AUDIENCE, expiration: '15m', algorithm: 'HS384' }
    ]) {
      const invalid = await new SignJWT({ sid: sessionId }).setSubject(userId).setProtectedHeader({ alg: options.algorithm, typ: 'JWT' })
        .setIssuer(options.issuer).setAudience(options.audience).setIssuedAt().setExpirationTime(options.expiration).sign(authConfig.signingKey);
      await expect(security.verifyAccess(invalid)).rejects.toMatchObject({ status: 401 });
    }
    const signedByOther = await new Security({ ...authConfig, signingKey: randomBytes(32) }).issueAccess(userId, sessionId, 'BROWSER');
    await expect(security.verifyAccess(signedByOther)).rejects.toMatchObject({ status: 401 });
  });
  it('accepts canonical public P-256 SPKI and rejects private, RSA and other curves', () => {
    const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pem = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();
    expect(validatePublicKey(pem).fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(validatePublicKey(pem.replaceAll('\n', '\r\n'))).toEqual(validatePublicKey(pem));
    for (const invalid of [
      keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'pem', type: 'spki' }).toString()
    ]) expect(() => validatePublicKey(invalid)).toThrow();
  });
  it('binds signed pagination cursors to identity/filters and rejects tampering', () => {
    const pagination = new Pagination(security);
    const cursor = pagination.next(userId, 'outlet:a:search:active');
    expect(pagination.read(cursor, 'outlet:a:search:active')).toEqual({ id: userId });
    expect(() => pagination.read(cursor, 'outlet:b:search:active')).toThrow();
    expect(() => pagination.read('changed.' + cursor.split('.')[1], 'outlet:a:search:active')).toThrow();
    expect(equalHash(hashToken('a'), hashToken('b'))).toBe(false);
    expect(equalHash('bad', 'bad')).toBe(false);
  });
});
describe('P02 boundaries and secret redaction', () => {
  it('uses platform IP only on Vercel and ignores forwarded-header spoofing on direct requests', () => {
    let platformIp = '203.0.113.5';
    const request = { get: () => platformIp, socket: { remoteAddress: '127.0.0.1' } } as unknown as Request;
    expect(authenticationIp(request, false)).toBe('127.0.0.1');
    expect(authenticationIp(request, true)).toBe('203.0.113.5');
    platformIp = 'invalid, forwarded';
    expect(authenticationIp(request, true)).toBe('127.0.0.1');
  });
  it('rejects missing, weak, equal and noncanonical authentication keys', () => {
    const base = { NODE_ENV: 'test', JWT_SIGNING_KEY_BASE64: Buffer.alloc(32, 1).toString('base64'),
      APP_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 2).toString('base64'), AUTH_ISSUER: authConfig.issuer };
    expect(loadConfig(base).auth?.issuer).toBe(authConfig.issuer);
    for (const env of [
      { ...base, JWT_SIGNING_KEY_BASE64: '' }, { ...base, JWT_SIGNING_KEY_BASE64: 'weak' },
      { ...base, APP_ENCRYPTION_KEY_BASE64: base.JWT_SIGNING_KEY_BASE64 },
      { ...base, AUTH_ISSUER: 'http://example.invalid' }, { ...base, AUTH_ISSUER: 'https://example.invalid/path' }
    ]) expect(() => loadConfig(env)).toThrow(ConfigurationError);
  });
  it('redacts passwords, activation/refresh tokens, MFA and hardware secrets', () => {
    const output: string[] = [], destination = new PassThrough();
    destination.on('data', value => output.push(String(value)));
    const logger = createLogger({ environment: 'test', logLevel: 'info' }, destination);
    const secret = 'P02_SYNTHETIC_SECRET_CANARY';
    logger.info({ password: secret, refresh_token: secret, activation_token: secret, totp_code: secret,
      recovery_codes: [secret], provisioning_uri: secret, secret_base64url: secret,
      JWT_SIGNING_KEY_BASE64: secret, APP_ENCRYPTION_KEY_BASE64: secret, DROPBOX_APP_KEY:secret,DROPBOX_APP_SECRET:secret,DROPBOX_REFRESH_TOKEN:secret,RETENTION_DATABASE_URL:secret,JOB_TOKEN:secret,
      data: { refresh_token: secret, recovery_codes: [secret],DROPBOX_APP_SECRET:secret,DROPBOX_REFRESH_TOKEN:secret,RETENTION_DATABASE_URL:secret,JOB_TOKEN:secret } }, 'safe');
    expect(output.join('')).not.toContain(secret);
    expect(output.join('')).toContain('[REDACTED]');
  });
  it('strictly separates login/refresh channels and excludes unimplemented phases from the active contract', () => {
    expect(refreshSchema.safeParse({ channel: 'BROWSER', refresh_token: 'x'.repeat(43) }).success).toBe(false);
    expect(loginSchema.safeParse({ channel: 'BROWSER', login: 'fake', password: 'test', device_id: userId }).success).toBe(false);
    expect(loginSchema.safeParse({ channel: 'NATIVE', login: 'fake', password: 'test', totp_code: '123456' }).success).toBe(false);
    expect(setPasswordSchema.safeParse({ token: 'x'.repeat(43), password: 'short' }).success).toBe(false);
    const spec = activeOpenApi();
    expect(spec.info.version).toBe('0.8.0');
    expect(Object.values(spec.paths).reduce((sum, path) => sum + Object.keys(path).length, 0)).toBe(p02Operations.length + p03Operations.length + p0506Operations.length + p07Operations.length + 5);
    expect(Object.keys(spec.paths).join(' ')).not.toMatch(/evidence|bootstrap/);
    expect(JSON.stringify(spec.components.schemas.Outlet)).not.toMatch(/lat|lng|radius|accuracy|location|evidence/);
  });
});
