import { z } from 'zod';
import { uuidSchema, timestampSchema, safeIntegerSchema, reasonSchema, pageQuerySchema, pageSchema, userSchema } from './auth.js';
import { attendanceEventSchema, attendanceSessionSchema, hwEventSchema, intentSchema, monthSchema } from './attendance.js';
import { outletSchema } from './management.js';
import type { Operation } from './operations.js';

export const dateSchema = z.iso.date();
export const dayQuerySchema = pageQuerySchema.extend({ outlet_id: uuidSchema, date: dateSchema, search: z.string().max(100).optional() });
export const rangeQuerySchema = z.strictObject({ outlet_id: uuidSchema, from_date: dateSchema, to_date: dateSchema });
export const reviewQuerySchema = pageQuerySchema.extend({ outlet_id: uuidSchema, status: z.enum(['OPEN','RESOLVED','ALL']).default('OPEN') });
export const correctionOperationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('ADD'), intent: intentSchema, effective_at: timestampSchema }),
  z.strictObject({ kind: z.literal('ACCEPT_HW'), target_id: uuidSchema, effective_at: timestampSchema }),
  z.strictObject({ kind: z.literal('REJECT_HW'), target_id: uuidSchema }),
  z.strictObject({ kind: z.literal('VOID_EVENT'), target_id: uuidSchema })
]);
export const correctionPreviewRequestSchema = reasonSchema.extend({ projection_version: safeIntegerSchema, operations: z.array(correctionOperationSchema).min(1).max(100) });
export const correctionCommitSchema = correctionPreviewRequestSchema.extend({ preview_token: z.string().min(1).max(2000), idempotency_key: uuidSchema, acknowledge_current_state_change: z.boolean() });
export const projectionStateSchema = z.strictObject({ state: intentSchema, state_version: safeIntegerSchema, projection_version: safeIntegerSchema, open_session_id: uuidSchema.nullable() });
export const projectionSchema = z.strictObject({ state: projectionStateSchema, events: z.array(attendanceEventSchema), sessions: z.array(attendanceSessionSchema) });
export const correctionPreviewSchema = z.strictObject({ preview_token: z.string(), expires_at: timestampSchema, projection_version: safeIntegerSchema, reason: z.string(), operations: z.array(correctionOperationSchema), before: projectionSchema, after: projectionSchema, changes_current_state: z.boolean(), warnings: z.array(z.string()) });
export const correctionResultSchema = z.strictObject({ decision_ids: z.array(uuidSchema), state: projectionStateSchema });
export const employeeTimelineSchema = projectionSchema.extend({ timezone: z.string() });
export const employeeHistoryQuerySchema = pageQuerySchema.extend({ month: monthSchema });
export const employeeHistorySchema = employeeTimelineSchema.extend({ month: monthSchema, next_cursor: z.string().nullable() });
export const reviewSchema = z.strictObject({ id: uuidSchema, outlet_id: uuidSchema, employee_id: uuidSchema.nullable(), event_id: uuidSchema.nullable(), session_id: uuidSchema.nullable(), type: z.string(), status: z.enum(['OPEN','RESOLVED']), created_at: timestampSchema, note: z.string().nullable() });
export const hardwareDecisionSchema = z.strictObject({ id: uuidSchema, disposition: z.enum(['ACCEPTED','REJECTED','VOIDED']), attendance_event_id: uuidSchema.nullable(), previous_decision_id: uuidSchema.nullable(), reason: z.string(), actor_id: uuidSchema, created_at: timestampSchema });
export const reviewDetailSchema = z.strictObject({ review: reviewSchema, hardware_event: hwEventSchema.nullable(), hardware_device_id: uuidSchema.nullable(), received_at: timestampSchema.nullable(), canonical_payload: z.string().nullable(), payload_hash: z.string().nullable(), binding_id: uuidSchema.nullable(), suggested_employee: userSchema.nullable(), current_disposition: z.enum(['ACCEPTED','REQUIRES_REVIEW','REJECTED','VOIDED']).nullable(), linked_attendance_event: attendanceEventSchema.nullable(), decisions: z.array(hardwareDecisionSchema), warnings: z.array(z.string()) });
export const hourCategoriesSchema = z.strictObject({ accepted_seconds: safeIntegerSchema, pending_seconds: safeIntegerSchema, rejected_seconds: safeIntegerSchema, voided_seconds: safeIntegerSchema, incomplete_seconds: safeIntegerSchema, incomplete_session_count: safeIntegerSchema, unquantified_event_count: safeIntegerSchema });
export const dayMetricsSchema = hourCategoriesSchema.extend({ date: dateSchema, currently_in: safeIntegerSchema, completed_session_count: safeIntegerSchema, review_count: safeIntegerSchema });
export const dayReportSchema = z.strictObject({ outlet_id: uuidSchema, timezone: z.string(), server_time: timestampSchema, metrics: dayMetricsSchema, employees: z.array(z.strictObject({ employee: userSchema, sessions: z.array(attendanceSessionSchema), events: z.array(attendanceEventSchema) })), next_cursor: z.string().nullable() });
export const summaryReportSchema = z.strictObject({ outlet_id: uuidSchema, timezone: z.string(), from_date: dateSchema, to_date: dateSchema, server_time: timestampSchema, days: z.array(dayMetricsSchema) });
export const jobRequestSchema = z.strictObject({ run_id: uuidSchema });
export const jobResultSchema = z.strictObject({ run_id: uuidSchema, status: z.enum(['COMPLETED','RUNNING','FAILED']), processed_count: safeIntegerSchema, finished_at: timestampSchema.nullable() });
export const systemStatusSchema = z.strictObject({ server_time: timestampSchema, database_ready: z.boolean(), db_used_bytes: safeIntegerSchema, storage_used_bytes: safeIntegerSchema.nullable(), last_verified_backup_at: timestampSchema.nullable(), last_restore_test_at: timestampSchema.nullable(), stale_terminals: safeIntegerSchema, stale_displays: safeIntegerSchema, open_reviews: safeIntegerSchema, archive_status: z.enum(['NOT_CONFIGURED','AVAILABLE']), latest_stale_scan: jobResultSchema.nullable(), warnings: z.array(z.string()) });
const admin = 'FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes';
export const p0506Operations: readonly Operation[] = [
  { method:'get',path:'/admin/reports/outlets',summary:'List outlet metadata for explicitly permitted aggregate reporting',access:'FULL BROWSER MFA admin; outlet metadata only, no employee details',query:pageQuerySchema,response:pageSchema(outletSchema) },
  { method: 'get', path: '/admin/reports/day', summary: 'Read outlet-local day attendance and paginated employee timelines', access: admin, query: dayQuerySchema, response: dayReportSchema },
  { method: 'get', path: '/admin/reports/summary', summary: 'Read only aggregate local-day categories; inclusive range <=31 days', access: 'FULL BROWSER MFA admin; cross-outlet aggregate only permitted', query: rangeQuerySchema, response: summaryReportSchema },
  { method: 'get', path: '/admin/export', summary: 'Download spreadsheet-safe retained detail CSV; inclusive range <=31 days', access: admin, query: rangeQuerySchema, response: z.string(), responseType: 'csv' },
  { method: 'get', path: '/admin/employees/{employeeId}/timeline', summary: 'Read retained employee timeline and projection for correction', access: admin, response: employeeTimelineSchema },
  { method: 'get', path: '/admin/employees/{employeeId}/attendance', summary: 'Read paginated outlet-local monthly employee history', access: admin, query: employeeHistoryQuerySchema, response: employeeHistorySchema },
  { method: 'post', path: '/admin/employees/{employeeId}/corrections/preview', summary: 'Validate full proposed timeline and issue bound five-minute preview', access: admin, body: correctionPreviewRequestSchema, response: correctionPreviewSchema },
  { method: 'post', path: '/admin/employees/{employeeId}/corrections/commit', summary: 'Commit append-only decisions and rebuild projection atomically', access: admin, body: correctionCommitSchema, response: correctionResultSchema },
  { method: 'get', path: '/admin/reviews', summary: 'List authorized hardware and stale-session reviews', access: admin, query: reviewQuerySchema, response: pageSchema(reviewSchema) },
  { method: 'get', path: '/admin/reviews/{reviewId}', summary: 'Read immutable capture facts alongside decisions', access: admin, response: reviewDetailSchema },
  { method: 'post', path: '/admin/reviews/{reviewId}/resolve', summary: 'Append review note; never generate attendance', access: admin, body: reasonSchema, response: reviewSchema },
  { method: 'post', path: '/admin/hardware-events/{eventId}/reject', summary: 'Append rejection for an unresolved hardware observation', access: admin, body: reasonSchema, response: hardwareDecisionSchema },
  { method: 'get', path: '/super/system-status', summary: 'Read measured database size, stale devices and actual job evidence', access: 'FULL BROWSER MFA SUPER_ADMIN', response: systemStatusSchema },
  { method: 'post', path: '/jobs/scan-stale-sessions', summary: 'Flag overdue open sessions without closing; idempotent run ID', access: 'Configured JobBearer OR FULL BROWSER MFA SUPER_ADMIN with Origin + CSRF', body: jobRequestSchema, response: jobResultSchema }
];
export type CorrectionOperation = z.infer<typeof correctionOperationSchema>;
export type CorrectionInput = z.infer<typeof correctionPreviewRequestSchema>;
export type CorrectionCommit = z.infer<typeof correctionCommitSchema>;
export type Projection = z.infer<typeof projectionSchema>;
export type ReportMetrics = z.infer<typeof dayMetricsSchema>;
