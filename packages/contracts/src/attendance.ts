import { z } from 'zod';
import { uuidSchema, timestampSchema, safeIntegerSchema, pageQuerySchema, tokenSchema } from './auth.js';
import { outletSchema, bindingSchema } from './management.js';
import type { Operation } from './operations.js';

export const intentSchema = z.enum(['IN', 'OUT']);
export const monthSchema = z.string().regex(/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/);
export const attendanceQuerySchema = pageQuerySchema.extend({ month: monthSchema });
export const attendanceSessionSchema = z.strictObject({
  id: uuidSchema, outlet_id: uuidSchema, starts_at: timestampSchema, ends_at: timestampSchema.nullable(),
  duration_seconds: safeIntegerSchema.nullable(), review_status: z.enum(['REVIEWED', 'INCOMPLETE', 'FLAGGED'])
});
export const attendanceEventSchema = z.strictObject({
  id: uuidSchema, employee_id: uuidSchema, outlet_id: uuidSchema, intent: intentSchema,
  source: z.enum(['APP', 'HW', 'ADMIN']), effective_at: timestampSchema.nullable(),
  captured_at: timestampSchema.nullable(), received_at: timestampSchema,
  disposition: z.enum(['ACCEPTED', 'REQUIRES_REVIEW', 'REJECTED', 'VOIDED'])
});
export const employeeStateSchema = z.strictObject({
  employee_id: uuidSchema, state: intentSchema, state_version: safeIntegerSchema, projection_version: safeIntegerSchema,
  open_session: attendanceSessionSchema.nullable(), last_event: attendanceEventSchema.nullable(),
  review_count: safeIntegerSchema, outlet: outletSchema, server_time: timestampSchema
});
export const attendanceLogSchema = z.strictObject({
  month: monthSchema, timezone: z.string(), projection_version: safeIntegerSchema,
  items: z.array(attendanceEventSchema), sessions: z.array(attendanceSessionSchema), next_cursor: z.string().nullable()
});
export const appChallengeSchema = z.strictObject({ outlet_id: uuidSchema, intent: intentSchema, expected_state_version: safeIntegerSchema });
export const challengeSchema = z.strictObject({
  challenge_id: uuidSchema, nonce: tokenSchema, expires_at: timestampSchema, server_time: timestampSchema,
  expected_state_version: safeIntegerSchema, state: intentSchema
});
export const attendancePunchSchema = appChallengeSchema.extend({
  idempotency_key: uuidSchema, device_id: uuidSchema, challenge_id: uuidSchema, nonce: tokenSchema,
  qr_token: z.string().min(1).max(300), captured_at: timestampSchema
});
export const punchResultSchema = z.strictObject({
  disposition: z.literal('ACCEPTED'), event_id: uuidSchema, effective_at: timestampSchema,
  state: intentSchema, state_version: safeIntegerSchema, projection_version: safeIntegerSchema
});
export const hwChallengeSchema = z.strictObject({
  event_id: uuidSchema, slot: safeIntegerSchema, sensor_epoch: safeIntegerSchema,
  binding_revision: safeIntegerSchema, intent: intentSchema
});
const hwFields = {
  ...hwChallengeSchema.shape, sequence: safeIntegerSchema, boot_id: uuidSchema,
  monotonic_ms: safeIntegerSchema, supersedes_event_id: uuidSchema.optional()
};
const hwTimes = [
  { time_quality: z.literal('UNKNOWN'), captured_at: z.null(), last_sync_at: timestampSchema.nullable() },
  { time_quality: z.enum(['SYNCED', 'RTC']), captured_at: timestampSchema, last_sync_at: timestampSchema }
] as const;
export const hwEventSchema = z.union([
  ...hwTimes.map(time => z.strictObject({ ...hwFields, ...time, capture_mode: z.literal('ONLINE'),
    challenge_id: uuidSchema, expected_state_version: safeIntegerSchema })),
  ...hwTimes.map(time => z.strictObject({ ...hwFields, ...time, capture_mode: z.literal('OFFLINE') }))
]);
export const hwBatchSchema = z.strictObject({ events: z.array(hwEventSchema).min(1).max(50) });
export const hwAckSchema = z.strictObject({
  event_id: uuidSchema, sequence: safeIntegerSchema, acknowledged: z.boolean(),
  disposition: z.enum(['ACCEPTED', 'REQUIRES_REVIEW', 'REJECTED', 'UNACKNOWLEDGED']), receipt_id: uuidSchema.nullable(),
  code: z.string(), retryable: z.boolean(), state: intentSchema.nullable(), state_version: safeIntegerSchema.nullable()
});
export const hwBatchResultSchema = z.strictObject({ acks: z.array(hwAckSchema), server_time: timestampSchema });
export const hwConfigSchema = z.strictObject({
  device_id: uuidSchema, outlet_id: uuidSchema, config_version: safeIntegerSchema, sensor_epoch: safeIntegerSchema,
  server_time: timestampSchema, max_batch_size: safeIntegerSchema, heartbeat_seconds: safeIntegerSchema,
  offline_policy: z.literal('REVIEW_ALL'), online_capture_max_age_seconds: safeIntegerSchema, minimum_queue_capacity: safeIntegerSchema
});
export const hwBindingsSchema = z.strictObject({ sensor_epoch: safeIntegerSchema, bindings_version: safeIntegerSchema, items: z.array(bindingSchema) });
export const hwStatusSchema = z.strictObject({
  event_id: uuidSchema, sequence: safeIntegerSchema, ingestion: hwAckSchema,
  current_disposition: z.enum(['ACCEPTED', 'REQUIRES_REVIEW', 'REJECTED', 'VOIDED']),
  attendance_event_id: uuidSchema.nullable(), review_id: uuidSchema.nullable()
});
export const hwHeartbeatSchema = z.strictObject({
  firmware_version: z.string().max(80), queue_depth: safeIntegerSchema, sensor_epoch: safeIntegerSchema,
  time_quality: z.enum(['SYNCED', 'RTC', 'UNKNOWN']), last_sync_at: timestampSchema.nullable(), uptime_seconds: safeIntegerSchema
});
export const heartbeatResultSchema = z.strictObject({ server_time: timestampSchema, config_version: safeIntegerSchema });
export type AttendancePunch = z.infer<typeof attendancePunchSchema>;
export type AttendanceQuery = z.infer<typeof attendanceQuerySchema>;
export type PunchResult = z.infer<typeof punchResultSchema>;
export type HwEvent = z.infer<typeof hwEventSchema>;
export type HwAck = z.infer<typeof hwAckSchema>;
export type HwChallenge = z.infer<typeof hwChallengeSchema>;
export const p03Operations: readonly Operation[] = [
  { method: 'get', path: '/me/state', summary: 'Read authoritative own attendance state', access: 'NATIVE EMPLOYEE; BOOTSTRAP permitted', response: employeeStateSchema },
  { method: 'get', path: '/me/attendance', summary: 'Read own local-month attendance with stable cursors', access: 'NATIVE EMPLOYEE; BOOTSTRAP permitted', query: attendanceQuerySchema, response: attendanceLogSchema },
  { method: 'post', path: '/attendance/challenges', summary: 'Issue bound single-use 60-second challenge', access: 'FULL NATIVE EMPLOYEE; approved session device', body: appChallengeSchema, response: challengeSchema },
  { method: 'post', path: '/attendance/punches', summary: 'Verify raw P-256 signature and atomically persist explicit intent or replay receipt', access: 'FULL NATIVE EMPLOYEE; exact ATT2-APP bytes, approved device; receipt before expiry checks', body: attendancePunchSchema, response: punchResultSchema, status: 201 },
  { method: 'get', path: '/hardware/config', summary: 'Read authenticated terminal configuration and outlet', access: 'ATT2-HW HMAC; empty body; exact path, no query', response: hwConfigSchema },
  { method: 'get', path: '/hardware/bindings', summary: 'Read current terminal-scoped binding map', access: 'ATT2-HW HMAC; empty body; exact path, no query', response: hwBindingsSchema },
  { method: 'post', path: '/hardware/challenges', summary: 'Issue bound online event challenge', access: 'ATT2-HW HMAC; current binding and outlet membership', body: hwChallengeSchema, response: challengeSchema },
  { method: 'post', path: '/hardware/events', summary: 'Ingest at most 50 observations in independent durable transactions', access: 'ATT2-HW HMAC; <=256 KiB; RFC8785 item hash; immutable acknowledgments; offline review', body: hwBatchSchema, response: hwBatchResultSchema },
  { method: 'get', path: '/hardware/events/{eventId}', summary: 'Read own immutable ingestion acknowledgment and current review decision', access: 'ATT2-HW HMAC; authenticated terminal ownership', response: hwStatusSchema },
  { method: 'post', path: '/hardware/heartbeat', summary: 'Update terminal liveness and queue status', access: 'ATT2-HW HMAC', body: hwHeartbeatSchema, response: heartbeatResultSchema }
];
