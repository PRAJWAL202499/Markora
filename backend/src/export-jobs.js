import { archiveCsv } from './attendance-reports.js';
import { transaction } from './db.js';
import { DropboxError } from './dropbox-client.js';
import { queueDueExports } from './export-schedule.js';

export const jobColumns = `id, type, period_start::text AS "periodStart", period_end::text AS "periodEnd",
  status, attempts, revision, path, last_error AS "lastError", last_success AS "lastSuccess"`;

async function recordFailure(db, job, error, at) {
  await db.query(`UPDATE markora.export_jobs SET status = 'FAILED', last_error = $2
    WHERE id = $1`, [job.id, error]);
  await db.query(`INSERT INTO markora.notifications
    (organization_id, recipient_user_id, type, related_id, created_at)
    SELECT organization_id, id, 'EXPORT_FAILURE', $2, $3
    FROM markora.users WHERE organization_id = $1 AND role = 'SUPER_ADMIN' AND active
    ON CONFLICT (organization_id, recipient_user_id, type, related_id)
    DO UPDATE SET read_at = NULL, created_at = excluded.created_at`, [job.organization_id, job.id, at]);
}

async function processExport(pool, dropbox, job, now) {
  let report;
  try {
    report = await archiveCsv(pool, job, now());
  } catch {
    // Keep SQL errors and any report data out of export history.
    console.warn('An export report could not be generated.');
  }
  if (report?.readyAt) {
    await pool.query(`UPDATE markora.export_jobs SET due_at = $3
      WHERE id = $1 AND revision = $2 AND status = 'QUEUED'`, [job.id, job.revision, report.readyAt]);
    return 'deferred';
  }
  return transaction(pool, async (db) => {
    // Generate the CSV before locking the job. Attendance corrections take the attendance locks first.
    const { rows: [connection] } = await db.query(`SELECT encrypted_refresh_token FROM markora.dropbox_connections
      WHERE organization_id = $1 AND encrypted_refresh_token IS NOT NULL FOR SHARE`, [job.organization_id]);
    if (!connection) return 'skipped';
    const claimed = await db.query(`UPDATE markora.export_jobs SET attempts = attempts + 1
      WHERE id = $1 AND revision = $2 AND status = 'QUEUED'`, [job.id, job.revision]);
    if (!claimed.rowCount) return 'skipped';
    if (!report) {
      await recordFailure(db, job, 'Could not generate the report. Retry the export.', now());
      return 'failed';
    }
    try {
      const accessToken = await dropbox.accessToken(job.organization_id, connection.encrypted_refresh_token);
      await dropbox.upload(accessToken, job.path, report.body);
    } catch (error) {
      const message = error instanceof DropboxError ? error.message : 'Could not reach Dropbox. Retry the export.';
      await recordFailure(db, job, message, now());
      return 'failed';
    }
    await db.query(`UPDATE markora.export_jobs SET status = 'SUCCEEDED', last_error = NULL, last_success = $2
      WHERE id = $1`, [job.id, now()]);
    return 'succeeded';
  });
}

export function runDueExports(pool, dropbox, now) {
  return transaction(pool, async (guard) => {
    const result = { busy: false, succeeded: 0, failed: 0, deferred: 0, skipped: 0 };
    const { rows: [{ locked }] } = await guard.query('SELECT pg_try_advisory_xact_lock($1, $2) AS locked', [82951, 2]);
    if (!locked) return { ...result, busy: true };

    const at = now();
    await transaction(pool, (db) => queueDueExports(db, at));
    const { rows: jobs } = await pool.query(`SELECT j.id, j.organization_id, j.type, j.revision, j.path,
      j.period_start::text AS "periodStart", j.period_end::text AS "periodEnd"
      FROM markora.export_jobs j JOIN markora.dropbox_connections c USING (organization_id)
      WHERE j.status = 'QUEUED' AND j.due_at <= $1 AND c.encrypted_refresh_token IS NOT NULL
      ORDER BY j.due_at, j.id LIMIT 3`, [at]);
    const started = Date.now();
    for (const job of jobs) {
      if (Date.now() - started > 30_000) break;
      const outcome = await processExport(pool, dropbox, job, now);
      result[outcome]++;
    }
    return result;
  });
}
