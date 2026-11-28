import { z } from 'zod';
import { uuidSchema, timestampSchema, safeIntegerSchema, reasonSchema } from './auth.js';
import { heartbeatResultSchema } from './attendance.js';
import type { Operation } from './operations.js';

// Version 2.0 display wire shapes. Credentials/signing keys are different secrets.
export const outletSummarySchema = z.strictObject({ id: uuidSchema, code: z.string(), name: z.string(), timezone: z.string() });
export const pairSchema = z.strictObject({ pairing_token: z.string().min(20).max(200) });
export const pairingResultSchema = z.strictObject({ display_id: uuidSchema, pairing_token: z.string(), expires_at: timestampSchema });
export const pairResultSchema = z.strictObject({ display_id: uuidSchema, display_token: z.string(), outlet: outletSummarySchema });
export const att2TokenSchema = z.string().max(300).regex(/^ATT2\.[0-9a-f-]{36}\.[a-z0-9_-]{1,64}\.(0|[1-9][0-9]{0,15})\.[A-Za-z0-9_-]{22}$/);
export const qrResultSchema = z.strictObject({
  qr_token: att2TokenSchema, display_refresh_at: timestampSchema, token_valid_until: timestampSchema,
  server_time: timestampSchema, outlet: outletSummarySchema
});
export const displayHeartbeatSchema = z.strictObject({ app_version: z.string().max(80), last_qr_interval: safeIntegerSchema.optional() });
export const qrRotationResultSchema = z.strictObject({ outlet_id: uuidSchema, key_id: z.string(), previous_key_expires_at: timestampSchema });
export type QrResult = z.infer<typeof qrResultSchema>;
export type PairResult = z.infer<typeof pairResultSchema>;
export type DisplayHeartbeat = z.infer<typeof displayHeartbeatSchema>;
export type OutletSummary = z.infer<typeof outletSummarySchema>;
export const p04Operations: readonly Operation[] = [
  { method: 'post', path: '/display/pair', summary: 'Atomically consume a ten-minute one-time pairing token', access: 'Public pairing token, IP/token rate limited; returns only its display credential', body: pairSchema, response: pairResultSchema },
  { method: 'get', path: '/display/qr', summary: 'Generate the shared current outlet ATT2 QR using server time', access: 'Current active Display credential, QR scope; own active outlet only; no-store', response: qrResultSchema },
  { method: 'post', path: '/display/heartbeat', summary: 'Update display health approximately every 300 seconds', access: 'Current active Display credential, HEARTBEAT scope; own active outlet only; no-store', body: displayHeartbeatSchema, response: heartbeatResultSchema }
];
// Admin operations join P02's existing MFA/CSRF authorization and services.
export const displayAdminOperations: readonly Operation[] = [
  { method: 'post', path: '/super/displays/{displayId}/pairing', summary: 'Revoke prior credentials and issue a show-once ten-minute pairing token', access: 'MFA SUPER_ADMIN; browser Origin/CSRF', body: reasonSchema, response: pairingResultSchema, status: 201 },
  { method: 'post', path: '/super/outlets/{outletId}/rotate-qr-key', summary: 'Rotate server-only ATT2 key with bounded previous-token overlap', access: 'MFA SUPER_ADMIN; browser Origin/CSRF; never returns signing secrets', body: reasonSchema, response: qrRotationResultSchema }
];
