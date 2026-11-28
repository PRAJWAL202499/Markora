// Integration example for the external teams. No credentials are provisioned here.
import { createHash, createHmac, sign } from 'node:crypto';
import type { AttendancePunch } from '@markora/contracts';

export function prepareMobilePunch(bodyUtf8: string, privateKeyPem: string) {
  const input = JSON.parse(bodyUtf8) as AttendancePunch;
  const bytes = Buffer.from(bodyUtf8, 'utf8');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const message = ['ATT2-APP', 'POST', '/api/v1/attendance/punches', input.device_id, input.challenge_id, input.nonce, input.idempotency_key, hash].join('\n');
  return { bytes, message, headers: { 'Content-Type': 'application/json', 'X-Device-Id': input.device_id,
    'X-Device-Signature': sign('sha256', Buffer.from(message, 'utf8'), { key: privateKeyPem, dsaEncoding: 'der' }).toString('base64url') } };
}
export function prepareHardwareRequest(method: 'GET' | 'POST', path: string, bodyUtf8: string,
  credential: { device_id: string; key_id: string; secret_base64url: string }, timestamp: number, nonce: string) {
  if (!path.startsWith('/api/v1/hardware/') || path.includes('?') || path.endsWith('/') || (method === 'GET' && bodyUtf8)) throw new Error('Use the documented exact path and body');
  const bytes = Buffer.from(bodyUtf8, 'utf8');
  const message = ['ATT2-HW', method, path, credential.device_id, credential.key_id, String(timestamp), nonce, createHash('sha256').update(bytes).digest('hex')].join('\n');
  return { bytes, message, headers: {
    'X-HW-Device-Id': credential.device_id, 'X-HW-Key-Id': credential.key_id, 'X-HW-Timestamp': String(timestamp), 'X-HW-Nonce': nonce,
    'X-HW-Signature': createHmac('sha256', Buffer.from(credential.secret_base64url, 'base64url')).update(message, 'utf8').digest('base64url')
  } };
}
