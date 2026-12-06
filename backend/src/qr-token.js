import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ManagementError } from './management.js';

const header = Buffer.from('{"alg":"HS256","typ":"markora-qr+jws"}').toString('base64url');
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const segment = /^[A-Za-z0-9_-]+$/;

function mac(secret, input) {
  if (!secret) throw new ManagementError(503, 'SERVICE_UNAVAILABLE', 'Attendance QR is unavailable.');
  return createHmac('sha256', secret).update(input, 'ascii').digest();
}

export function issueQrToken(secret, kiosk, at) {
  const issuedAtMs = at.getTime();
  const expiresAtMs = Math.min(issuedAtMs + kiosk.qr_interval_seconds * 1000, kiosk.session_expires_at.getTime());
  const claims = {
    v: 1, organizationId: kiosk.organization_id, outletId: kiosk.outlet_id, kioskId: kiosk.id,
    issuedAtMs, expiresAtMs, nonce: randomBytes(12).toString('base64url'),
  };
  const input = header + '.' + Buffer.from(JSON.stringify(claims)).toString('base64url');
  return { qrToken: input + '.' + mac(secret, input).toString('base64url'), expiresAt: new Date(expiresAtMs) };
}

export function verifyQrToken(secret, token, receivedAt, employee) {
  const invalid = () => new ManagementError(400, 'QR_INVALID', 'Scan a valid attendance QR.');
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== header || !parts.every((part) => segment.test(part))) throw invalid();
  const provided = Buffer.from(parts[2], 'base64url');
  if (provided.length !== 32 || provided.toString('base64url') !== parts[2]
      || !timingSafeEqual(mac(secret, parts[0] + '.' + parts[1]), provided)) throw invalid();

  let claims;
  try {
    const payload = Buffer.from(parts[1], 'base64url');
    if (payload.toString('base64url') !== parts[1]) throw invalid();
    claims = JSON.parse(payload.toString('utf8'));
  } catch {
    throw invalid();
  }
  if (!claims || claims.v !== 1
      || ![claims.organizationId, claims.outletId, claims.kioskId].every((id) =>
        typeof id === 'string' && uuidPattern.test(id))
      || typeof claims.nonce !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(claims.nonce)
      || !Number.isSafeInteger(claims.issuedAtMs) || !Number.isSafeInteger(claims.expiresAtMs)
      || claims.issuedAtMs < 0 || claims.issuedAtMs > receivedAt.getTime()
      || claims.expiresAtMs <= claims.issuedAtMs || claims.expiresAtMs - claims.issuedAtMs > 30_000) throw invalid();
  if (employee && employee.organization_id !== claims.organizationId) throw invalid();
  if (employee && employee.outlet_id !== claims.outletId) {
    throw new ManagementError(403, 'WRONG_OUTLET', 'Scan the QR at your assigned outlet.');
  }
  if (receivedAt.getTime() >= claims.expiresAtMs) {
    throw new ManagementError(409, 'QR_EXPIRED', 'Scan the current attendance QR.');
  }
  return claims;
}
