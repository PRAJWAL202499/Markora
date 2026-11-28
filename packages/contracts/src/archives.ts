import { z } from 'zod';
import { pageQuerySchema, safeIntegerSchema, timestampSchema, uuidSchema } from './auth.js';
import type { Operation } from './operations.js';

const date = z.iso.date();
export const archiveQuerySchema = pageQuerySchema.extend({
  outlet_id: uuidSchema, from_date: date.optional(), to_date: date.optional()
});
export const archiveSchema = z.strictObject({
  id: uuidSchema, outlet_id: uuidSchema, outlet_code: z.string(), date, timezone: z.string(),
  verification_status: z.enum(['PENDING', 'UPLOADED', 'VERIFIED', 'FAILED']), dirty: z.boolean(),
  required_source_version: safeIntegerSchema, verified_source_version: safeIntegerSchema.nullable(),
  schema_version: z.string().nullable(), source_projection: z.string().nullable(),
  file_size: safeIntegerSchema.nullable(), row_count: safeIntegerSchema.nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(), revision: z.string().nullable(),
  created_at: timestampSchema, uploaded_at: timestampSchema.nullable(), verified_at: timestampSchema.nullable(),
  purge_not_before: timestampSchema, purged_at: timestampSchema.nullable(),
  live_detail_count: safeIntegerSchema, retention_block_reasons: z.array(z.string()),
  attempt_count: safeIntegerSchema, last_error_code: z.string().nullable(),
  next_retry_at: timestampSchema.nullable(), downloadable: z.boolean()
});
export const archivePageSchema = z.strictObject({
  available: z.boolean(), message: z.string(), items: z.array(archiveSchema), next_cursor: z.string().nullable()
});
export const archiveJobRequestSchema = z.strictObject({ run_id: uuidSchema, max_dates: z.number().int().min(1).max(100).default(10) });
export const retentionJobRequestSchema = z.strictObject({
  run_id: uuidSchema, dry_run: z.boolean().default(true), batch_size: z.number().int().min(1).max(5000).default(500),
  max_dates: z.number().int().min(1).max(100).default(10), owner_approval_id: uuidSchema.optional()
});
export const archiveJobResultSchema = z.strictObject({
  run_id: uuidSchema, status: z.enum(['RUNNING', 'COMPLETED', 'FAILED']), started_at: timestampSchema,
  finished_at: timestampSchema.nullable(), attempt_count: safeIntegerSchema,
  processed_count: safeIntegerSchema, verified_count: safeIntegerSchema, failed_count: safeIntegerSchema,
  remaining: z.boolean(), errors: z.array(z.strictObject({ outlet_id: uuidSchema, date, code: z.string() }))
});
export const deletionCountsSchema = z.strictObject({
  attendance_sessions: safeIntegerSchema, attendance_events: safeIntegerSchema, hw_events: safeIntegerSchema,
  hw_event_decisions: safeIntegerSchema, event_decisions: safeIntegerSchema, review_items: safeIntegerSchema,
  review_notes: safeIntegerSchema, attendance_outbox: safeIntegerSchema, correction_history: safeIntegerSchema
});
export const retentionReasonSchema = z.strictObject({ outlet_id: uuidSchema, date, reason: z.string(), detail_count: safeIntegerSchema });
export const retentionJobResultSchema = z.strictObject({
  run_id: uuidSchema, status: z.enum(['RUNNING', 'COMPLETED', 'FAILED']), started_at: timestampSchema,
  finished_at: timestampSchema.nullable(), attempt_count: safeIntegerSchema, dry_run: z.boolean(),
  eligible_count: safeIntegerSchema, blocked_count: safeIntegerSchema, skipped_count: safeIntegerSchema,
  proposed: deletionCountsSchema, deleted: deletionCountsSchema, reasons: z.array(retentionReasonSchema),
  remaining: z.boolean(), error_code: z.string().nullable()
});
const admin = 'FULL BROWSER MFA admin; own outlet only, SUPER_ADMIN any outlet; Express rechecks live authority. No client Dropbox paths or URLs.';
const job = 'Configured Job <JOB_TOKEN> OR FULL BROWSER MFA SUPER_ADMIN with allowed Origin and session CSRF; durable run ID and database lease.';
export const p07Operations: readonly Operation[] = [
  { method: 'get', path: '/admin/archives', summary: 'List private daily archive manifests, verification and live retention exceptions', access: admin, query: archiveQuerySchema, response: archivePageSchema },
  { method: 'get', path: '/admin/archives/{archiveId}/download', summary: 'Verify and download a private daily CSV through Express; audit every attempt', access: admin, response: z.string(), responseType: 'csv' },
  { method: 'post', path: '/jobs/archive-attendance', summary: 'Privately archive completed local dates; bounded retry and missed-date catch-up', access: job, body: archiveJobRequestSchema, response: archiveJobResultSchema },
  { method: 'post', path: '/jobs/apply-retention', summary: 'Dry-run by default; verified-archive-gated, bounded exact 168-hour retention', access: job + ' Destructive work uses the separate retention connection. Production requires a run-bound, unexpired owner approval created by the migration operator.', body: retentionJobRequestSchema, response: retentionJobResultSchema }
];
export type ArchiveManifest = z.infer<typeof archiveSchema>;
export type ArchiveQuery = z.infer<typeof archiveQuerySchema>;
export type ArchiveJobInput = z.infer<typeof archiveJobRequestSchema>;
export type ArchiveJobResult = z.infer<typeof archiveJobResultSchema>;
export type RetentionJobInput = z.infer<typeof retentionJobRequestSchema>;
export type RetentionJobResult = z.infer<typeof retentionJobResultSchema>;
export type DeletionCounts = z.infer<typeof deletionCountsSchema>;
