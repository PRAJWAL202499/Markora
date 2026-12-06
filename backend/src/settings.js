import { Router } from 'express';
import { fields, invalid, managementErrors, missing, ownerRoles } from './management.js';
import { authorize, requireSession } from './session.js';

const columns = `qr_interval_seconds AS "qrIntervalSeconds", late_allowance_minutes AS "lateAllowanceMinutes",
  weekly_export_day AS "weeklyExportDay", to_char(weekly_export_time, 'HH24:MI') AS "weeklyExportTime"`;

export function settingsRouter({ pool, webOrigin }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: ownerRoles }));
  router.get('/', async (req, res) => {
    const { rows: [data] } = await pool.query(
      'SELECT ' + columns + ' FROM markora.organization_settings WHERE organization_id = $1',
      [req.auth.user.organization_id],
    );
    if (!data) missing('Settings');
    return res.json({ data });
  });
  router.patch('/', async (req, res) => {
    const { qrIntervalSeconds: qr, lateAllowanceMinutes: late } = fields(req.body, ['qrIntervalSeconds', 'lateAllowanceMinutes']);
    if (qr === undefined && late === undefined) invalid('Supply at least one attendance setting.');
    if (qr !== undefined && (!Number.isInteger(qr) || qr < 5 || qr > 30)) invalid('qrIntervalSeconds must be 5 through 30.');
    if (late !== undefined && (!Number.isInteger(late) || late < 0 || late > 2147483647)) {
      invalid('lateAllowanceMinutes must be a nonnegative whole number.');
    }
    const { rows: [data] } = await pool.query(`
      UPDATE markora.organization_settings
      SET qr_interval_seconds = COALESCE($2, qr_interval_seconds),
        late_allowance_minutes = COALESCE($3, late_allowance_minutes),
        settings_version = settings_version + 1
      WHERE organization_id = $1 RETURNING ${columns}
    `, [req.auth.user.organization_id, qr ?? null, late ?? null]);
    if (!data) missing('Settings');
    return res.json({ data });
  });
  router.use(managementErrors);
  return router;
}
