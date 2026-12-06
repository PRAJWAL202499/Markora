import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { transaction } from './db.js';
import { jobColumns, runDueExports } from './export-jobs.js';
import { apiError } from './http.js';
import { conflict, invalid, managementErrors, missing, ownerRoles, sendPage, uuid } from './management.js';
import { authorize, requireSession } from './session.js';

const types = ['WEEKLY', 'MONTHLY'];
const statuses = ['QUEUED', 'FAILED', 'SUCCEEDED'];
const encodedSecret = /^[A-Za-z0-9_-]{43}$/;

export function readExportTriggerSecret(env) {
  const secret = env.EXPORT_TRIGGER_SECRET;
  if (!secret) return undefined;
  if (!encodedSecret.test(secret) || Buffer.from(secret, 'base64url').toString('base64url') !== secret) {
    throw new Error('EXPORT_TRIGGER_SECRET must encode 32 bytes as unpadded Base64url.');
  }
  return secret;
}

export function scheduledExportHandler({ pool, dropbox, exportTriggerSecret, now }) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!exportTriggerSecret || !dropbox) {
      return apiError(res, 503, 'SERVICE_UNAVAILABLE', 'Scheduled exports are not configured.');
    }
    const supplied = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('Authorization') ?? '')?.[1];
    if (!supplied || !timingSafeEqual(Buffer.from(supplied), Buffer.from(exportTriggerSecret))) {
      return apiError(res, 401, 'UNAUTHENTICATED', 'Scheduler authentication is required.');
    }
    return res.json({ data: await runDueExports(pool, dropbox, now) });
  };
}

export function exportsRouter({ pool, webOrigin, now }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: ownerRoles }));
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/', async (req, res) => {
    const { type, status } = req.query;
    if (type !== undefined && !types.includes(type)) invalid('Invalid export type.');
    if (status !== undefined && !statuses.includes(status)) invalid('Invalid export status.');
    return sendPage(pool, res, req.query, `SELECT ${jobColumns} FROM markora.export_jobs WHERE organization_id = $1
      AND ($2::text IS NULL OR type = $2) AND ($3::text IS NULL OR status = $3)`,
    [req.auth.user.organization_id, type ?? null, status ?? null], 'period_end DESC, id DESC');
  });

  router.post('/:id/retry', async (req, res) => {
    const id = uuid(req.params.id, 'exportId');
    const org = req.auth.user.organization_id;
    const data = await transaction(pool, async (db) => {
      const { rows: [job] } = await db.query(`SELECT ${jobColumns} FROM markora.export_jobs
        WHERE organization_id = $1 AND id = $2 FOR UPDATE`, [org, id]);
      if (!job) missing('Export');
      if (job.status === 'SUCCEEDED') conflict('This export has already succeeded.');
      if (job.status === 'QUEUED') return job;
      const { rows: [queued] } = await db.query(`UPDATE markora.export_jobs
        SET status = 'QUEUED', due_at = $3, last_error = NULL WHERE organization_id = $1 AND id = $2
        RETURNING ${jobColumns}`, [org, id, now()]);
      return queued;
    });
    return res.json({ data });
  });

  router.use(managementErrors);
  return router;
}
