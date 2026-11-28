import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import type { AttendancePunch } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';

export const bodyHash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
export function appMessage(input: Pick<AttendancePunch, 'device_id' | 'challenge_id' | 'nonce' | 'idempotency_key'>, bytes: Buffer): string {
  return ['ATT2-APP', 'POST', '/api/v1/attendance/punches', input.device_id, input.challenge_id, input.nonce, input.idempotency_key, bodyHash(bytes)].join('\n');
}
export function decodeSignature(value: string | undefined, size?: number): Buffer {
  if (!value || value.length > 128 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new HttpError(400, 'SIGNATURE_FORMAT_INVALID', 'Use unpadded base64url signature bytes.');
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.toString('base64url') !== value || (size !== undefined && bytes.length !== size)) {
    throw new HttpError(400, 'SIGNATURE_FORMAT_INVALID', 'The signature encoding is invalid.');
  }
  return bytes;
}
function validDer(bytes: Buffer): boolean {
  // P-256 r/s are positive, minimally encoded DER INTEGERs of at most 33 bytes.
  if (bytes.length < 8 || bytes.length > 72 || bytes[0] !== 0x30 || bytes[1] !== bytes.length - 2) return false;
  let offset = 2;
  for (let i = 0; i < 2; i++) {
    if (bytes[offset++] !== 2) return false;
    const length = bytes[offset++]!;
    if (length < 1 || length > 33 || offset + length > bytes.length || bytes[offset]! >= 128 ||
      (length > 1 && bytes[offset] === 0 && bytes[offset + 1]! < 128)) return false;
    offset += length;
  }
  return offset === bytes.length;
}
export function verifyAppSignature(pem: string, input: AttendancePunch, bytes: Buffer, signature: string | undefined): void {
  const der = decodeSignature(signature);
  if (!validDer(der)) throw new HttpError(400, 'SIGNATURE_FORMAT_INVALID', 'Use ASN.1 DER P-256 signature bytes.');
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
    !verify('sha256', Buffer.from(appMessage(input, bytes), 'utf8'), { key, dsaEncoding: 'der' }, der)) {
    throw new HttpError(401, 'SIGNATURE_INVALID', 'Device signature verification failed.');
  }
}
export function hardwareMessage(method: string, path: string, deviceId: string, keyId: string, timestamp: string, nonce: string, bytes: Buffer): string {
  return ['ATT2-HW', method, path, deviceId, keyId, timestamp, nonce, bodyHash(bytes)].join('\n');
}
export function verifyHmac(secret: Buffer, message: string, signature: string | undefined): void {
  const supplied = decodeSignature(signature, 32);
  const expected = createHmac('sha256', secret).update(message, 'utf8').digest();
  if (secret.length !== 32 || !timingSafeEqual(supplied, expected)) throw new HttpError(401, 'SIGNATURE_INVALID', 'Terminal signature verification failed.');
}
// RFC8785 for the constrained JSON domain: finite safe integers and well-formed
// Unicode strings. ECMAScript JSON number/string serialization and UTF-16 key order.
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return JSON.stringify(value);
  if (typeof value === 'string' && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'object' && value !== null) {
    const object = value as Record<string, unknown>;
    return '{' + Object.keys(object).sort().map(key => canonicalJson(key) + ':' + canonicalJson(object[key])).join(',') + '}';
  }
  throw new HttpError(400, 'VALIDATION_ERROR', 'The observation must use canonicalization-safe JSON.');
}
export function requireUniqueJsonKeys(bytes: Buffer): void {
  // JSON.parse alone loses duplicate object members, which I-JSON/RFC8785 forbids.
  const input = bytes.toString('utf8');
  // eslint-disable-next-line no-control-regex -- JSON strings forbid raw control characters.
  const pattern = /\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null|\{|\}|\[|\]|,|:)/gy;
  let position = 0;
  function token(): string {
    pattern.lastIndex = position;
    const match = pattern.exec(input);
    if (!match) throw new HttpError(400, 'VALIDATION_ERROR', 'Use valid I-JSON.');
    position = pattern.lastIndex;
    return match[1]!;
  }
  function value(first = token(), depth = 0): void {
    if (depth > 64) throw new HttpError(400, 'VALIDATION_ERROR', 'Observation nesting exceeds the allowed depth.');
    if (first === '{') {
      const keys = new Set<string>();
      let member = token();
      if (member === '}') return;
      for (;;) {
        if (!member.startsWith('"')) throw new HttpError(400, 'VALIDATION_ERROR', 'Use valid I-JSON.');
        const key = JSON.parse(member) as string;
        if (keys.has(key)) throw new HttpError(400, 'VALIDATION_ERROR', 'Duplicate observation fields are not allowed.');
        keys.add(key);
        if (token() !== ':') throw new HttpError(400, 'VALIDATION_ERROR', 'Use valid I-JSON.');
        value(token(), depth + 1);
        const separator = token();
        if (separator === '}') return;
        if (separator !== ',') throw new HttpError(400, 'VALIDATION_ERROR', 'Use valid I-JSON.');
        member = token();
      }
    }
    if (first === '[') {
      let item = token();
      if (item === ']') return;
      for (;;) {
        value(item, depth + 1);
        const separator = token();
        if (separator === ']') return;
        if (separator !== ',') throw new HttpError(400, 'VALIDATION_ERROR', 'Use valid I-JSON.');
        item = token();
      }
    }
    if (!first.startsWith('"') && !/^(?:-?[0-9]|true|false|null)/.test(first)) throw new HttpError(400, 'VALIDATION_ERROR', 'Use valid I-JSON.');
  }
  value();
  if (input.slice(position).trim()) throw new HttpError(400, 'VALIDATION_ERROR', 'Use valid I-JSON.');
}
