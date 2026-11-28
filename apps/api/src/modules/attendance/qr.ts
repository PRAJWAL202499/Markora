import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { uuidSchema, type QrResult } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { randomToken, type Security } from '../../security/crypto.js';

export const QR_INTERVAL_MS = 30000;
export { serverNow } from './engine.js';
// Generator and P03 verifier share these exact signing bytes and truncation.
function qrMac(prefix: string, secret: Buffer): Buffer {
  if (secret.length !== 32) throw new Error('Invalid server QR key');
  return createHmac('sha256', secret).update(prefix, 'ascii').digest().subarray(0, 16);
}
export function signQrToken(outletId: string, kid: string, interval: number, secret: Buffer): string {
  if (!uuidSchema.safeParse(outletId).success || !/^[a-z0-9_-]{1,64}$/.test(kid) || !Number.isSafeInteger(interval) || interval < 0) throw new Error('Invalid server QR parameters');
  const prefix = ['ATT2', outletId, kid, interval].join('.');
  return prefix + '.' + qrMac(prefix, secret).toString('base64url');
}
// Call only while the outlet row is locked, or in its creation transaction.
export async function ensureQrKey(client: PoolClient, security: Security, outletId: string, now: Date): Promise<{ keyId: string; created: boolean }> {
  const current = (await client.query<{ key_id: string }>('SELECT key_id FROM attendance_private.qr_keys WHERE outlet_id=$1 AND is_current', [outletId])).rows[0];
  if (current) return { keyId: current.key_id, created: false };
  const keyId = randomUUID();
  await insertQrKey(client, security, outletId, keyId, now);
  return { keyId, created: true };
}
async function insertQrKey(client: PoolClient, security: Security, outletId: string, keyId: string, startsAt: Date): Promise<void> {
  await client.query('INSERT INTO attendance_private.qr_keys (outlet_id,key_id,secret_encrypted,issued_at,is_current) VALUES ($1,$2,$3,$4,true)',
    [outletId, keyId, security.seal(randomToken(), 'qr:' + outletId + ':' + keyId), startsAt]);
}
export async function rotateQrKey(client: PoolClient, security: Security, outletId: string, now: Date) {
  const interval = Math.floor(now.getTime() / QR_INTERVAL_MS), keyId = randomUUID();
  const startsAt = new Date((interval + 1) * QR_INTERVAL_MS), expiresAt = new Date((interval + 2) * QR_INTERVAL_MS);
  // Activate at the next interval so every display has one identical QR for this interval.
  // A superseded pending key was never used; retire it immediately.
  await client.query('UPDATE attendance_private.qr_keys SET is_current=false, ' +
    'expires_at=CASE WHEN issued_at>$2 THEN $2 ELSE LEAST(COALESCE(expires_at,$3),$3) END, ' +
    'revoked_at=CASE WHEN issued_at>$2 THEN $2 ELSE revoked_at END WHERE outlet_id=$1 AND revoked_at IS NULL', [outletId, now, expiresAt]);
  await insertQrKey(client, security, outletId, keyId, startsAt);
  return { outlet_id: outletId, key_id: keyId, previous_key_expires_at: expiresAt.toISOString() };
}
export async function generateQr(client: PoolClient, security: Security, outletId: string, now: Date): Promise<Omit<QrResult, 'outlet'>> {
  const row = (await client.query<{ key_id: string; secret_encrypted: string }>(
    'SELECT key_id,secret_encrypted FROM attendance_private.qr_keys WHERE outlet_id=$1 AND revoked_at IS NULL AND issued_at<=$2 ' +
    'AND (expires_at IS NULL OR expires_at>$2) ORDER BY is_current DESC,issued_at DESC,key_id DESC LIMIT 1', [outletId, now])).rows[0];
  if (!row) throw new HttpError(503, 'QR_KEY_UNAVAILABLE', 'The outlet QR key is unavailable. Contact your administrator.', true);
  const secret = Buffer.from(security.unseal(row.secret_encrypted, 'qr:' + outletId + ':' + row.key_id), 'base64url');
  const interval = Math.floor(now.getTime() / QR_INTERVAL_MS);
  return { qr_token: signQrToken(outletId, row.key_id, interval, secret), server_time: now.toISOString(),
    display_refresh_at: new Date((interval + 1) * QR_INTERVAL_MS).toISOString(), token_valid_until: new Date((interval + 2) * QR_INTERVAL_MS).toISOString() };
}

export async function validateQr(client: PoolClient, security: Security, token: string, outletId: string, now: Date): Promise<void> {
  const parts = token.split('.');
  const [tag, outlet, kid, intervalText, mac] = parts;
  if (parts.length !== 5 || tag !== 'ATT2' || !uuidSchema.safeParse(outlet).success || !kid || !/^[a-z0-9_-]{1,64}$/.test(kid) ||
    !intervalText || !/^(0|[1-9][0-9]{0,15})$/.test(intervalText) || !Number.isSafeInteger(Number(intervalText)) || !mac || !/^[A-Za-z0-9_-]{22}$/.test(mac)) {
    throw new HttpError(400, 'QR_INVALID', 'The QR token format is invalid.');
  }
  if (outlet !== outletId) throw new HttpError(403, 'OUTLET_FORBIDDEN', 'Scan the QR for your assigned outlet.');
  const key = (await client.query<{ secret_encrypted: string }>('SELECT secret_encrypted FROM attendance_private.qr_keys WHERE outlet_id=$1 AND key_id=$2 AND revoked_at IS NULL AND issued_at<=$3 AND (expires_at IS NULL OR expires_at>$3)', [outletId, kid, now])).rows[0];
  if (!key) throw new HttpError(401, 'QR_SIGNATURE_INVALID', 'The QR signing key is unavailable.');
  const secret = Buffer.from(security.unseal(key.secret_encrypted, 'qr:' + outletId + ':' + kid), 'base64url');
  const expected = qrMac(parts.slice(0, 4).join('.'), secret);
  const supplied = Buffer.from(mac, 'base64url');
  if (secret.length !== 32 || supplied.toString('base64url') !== mac || !timingSafeEqual(supplied, expected)) throw new HttpError(401, 'QR_SIGNATURE_INVALID', 'QR signature verification failed.');
  const interval = Number(intervalText), current = Math.floor(now.getTime() / QR_INTERVAL_MS);
  if (interval > current) throw new HttpError(400, 'QR_FUTURE', 'The QR token is from a future interval.');
  if (interval < current - 1) throw new HttpError(410, 'QR_EXPIRED', 'Scan a fresh outlet QR.');
}
