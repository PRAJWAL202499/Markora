import {
  createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey,
  randomBytes, timingSafeEqual
} from 'node:crypto';
import argon2 from 'argon2';
import { SignJWT, jwtVerify } from 'jose';
import type { AppConfig } from '../config/env.js';
import { HttpError } from '../http/errors.js';

export const ACCESS_SECONDS = 900;
export const BROWSER_AUDIENCE = 'markora:browser';
export const NATIVE_AUDIENCE = 'markora:native';
export const passwordOptions = { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1, hashLength: 32 } as const;
export const hashPassword = (password: string): Promise<string> => argon2.hash(password, passwordOptions);
export const hashToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');
export const randomToken = (): string => randomBytes(32).toString('base64url');
export function equalHash(left: string, right: string): boolean {
  const a = Buffer.from(left, 'hex'), b = Buffer.from(right, 'hex');
  return a.length === 32 && b.length === 32 && timingSafeEqual(a, b);
}
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try { return await argon2.verify(hash, password); } catch { return false; }
}

export class Security {
  constructor(readonly config: NonNullable<AppConfig['auth']>) {}

  async issueAccess(userId: string, sessionId: string, channel: 'BROWSER' | 'NATIVE'): Promise<string> {
    return new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId).setIssuer(this.config.issuer)
      .setAudience(channel === 'BROWSER' ? BROWSER_AUDIENCE : NATIVE_AUDIENCE)
      .setIssuedAt().setExpirationTime(ACCESS_SECONDS + 's').sign(this.config.signingKey);
  }

  async verifyAccess(token: string): Promise<{ userId: string; sessionId: string; channel: 'BROWSER' | 'NATIVE' }> {
    try {
      const { payload, protectedHeader } = await jwtVerify(token, this.config.signingKey, {
        algorithms: ['HS256'], issuer: this.config.issuer,
        audience: [BROWSER_AUDIENCE, NATIVE_AUDIENCE], requiredClaims: ['sub', 'sid', 'iat', 'exp', 'iss', 'aud'],
        maxTokenAge: ACCESS_SECONDS, clockTolerance: 0
      });
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
      if (protectedHeader.typ !== 'JWT' || typeof payload.sub !== 'string' || !uuid.test(payload.sub) ||
          typeof payload.sid !== 'string' || !uuid.test(payload.sid) ||
          typeof payload.aud !== 'string' || ![BROWSER_AUDIENCE, NATIVE_AUDIENCE].includes(payload.aud) ||
          typeof payload.exp !== 'number' || typeof payload.iat !== 'number' ||
          payload.exp - payload.iat > ACCESS_SECONDS || payload.iat > Math.floor(Date.now() / 1000)) throw new Error();
      return { userId: payload.sub, sessionId: payload.sid, channel: payload.aud === BROWSER_AUDIENCE ? 'BROWSER' : 'NATIVE' };
    } catch {
      throw new HttpError(401, 'AUTH_REQUIRED', 'Your session has expired. Sign in again.');
    }
  }

  keyedHash(purpose: string, value: string): string {
    return createHmac('sha256', this.config.signingKey).update(purpose + '\n' + value).digest('hex');
  }

  csrf(sessionId: string): string {
    return createHmac('sha256', this.config.signingKey).update('Markora CSRF v1\n' + sessionId).digest('base64url');
  }

  seal(value: string, context: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.config.encryptionKey, nonce);
    cipher.setAAD(Buffer.from(context));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return ['v1', nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
  }

  unseal(value: string, context: string): string {
    const [version, nonce, tag, bytes, extra] = value.split('.');
    if (version !== 'v1' || !nonce || !tag || !bytes || extra) throw new Error('Invalid encrypted value');
    const decipher = createDecipheriv('aes-256-gcm', this.config.encryptionKey, Buffer.from(nonce, 'base64url'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(bytes, 'base64url')), decipher.final()]).toString('utf8');
  }
}

const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes: Uint8Array): string {
  let value = 0, bits = 0, output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; output += base32Alphabet[(value >>> bits) & 31]; }
  }
  if (bits) output += base32Alphabet[(value << (5 - bits)) & 31];
  return output;
}
export function decodeBase32(value: string): Buffer {
  let buffer = 0, bits = 0;
  const output: number[] = [];
  for (const character of value) {
    const digit = base32Alphabet.indexOf(character);
    if (digit < 0) throw new Error('Invalid TOTP seed');
    buffer = (buffer << 5) | digit; bits += 5;
    if (bits >= 8) { bits -= 8; output.push((buffer >>> bits) & 255); }
  }
  return Buffer.from(output);
}
export function totp(seed: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', decodeBase32(seed)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}
export function verifyTotp(seed: string, code: string, previousStep: number, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now / 30000);
  for (const candidate of [step, step - 1, step + 1]) {
    if (candidate <= previousStep || candidate < 0) continue;
    if (timingSafeEqual(Buffer.from(code), Buffer.from(totp(seed, candidate)))) return candidate;
  }
  return null;
}

export function validatePublicKey(pem: string): { pem: string; fingerprint: string } {
  try {
    // Never allow createPublicKey's implicit private-key import.
    if (!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\r?\n?$/.test(pem)) throw new Error();
    const key = createPublicKey({ key: pem, format: 'pem', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error();
    const der = key.export({ format: 'der', type: 'spki' });
    return { pem: key.export({ format: 'pem', type: 'spki' }).toString(), fingerprint: createHash('sha256').update(der).digest('hex') };
  } catch { throw new HttpError(400, 'VALIDATION_ERROR', 'Register a PEM SPKI P-256 public key.'); }
}
