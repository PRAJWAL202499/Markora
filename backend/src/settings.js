import { Router } from 'express';
import { transaction } from './db.js';
import { nextWeeklyAt, queueWeekly } from './export-schedule.js';
import { clockTime, fields, invalid, managementErrors, missing, ownerRoles } from './management.js';
import { authorize, requireSession } from './session.js';

const columns = `qr_interval_seconds AS "qrIntervalSeconds", late_allowance_minutes AS "lateAllowanceMinutes",
  weekly_export_day AS "weeklyExportDay", to_char(weekly_export_time, 'HH24:MI') AS "weeklyExportTime"`;

export function settingsRouter({ pool, webOrigin, now }) {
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
    const input = fields(req.body, ['qrIntervalSeconds', 'lateAllowanceMinutes', 'weeklyExportDay', 'weeklyExportTime']);
    const { qrIntervalSeconds: qr, lateAllowanceMinutes: late, weeklyExportDay: day, weeklyExportTime: time } = input;
    if (!Object.keys(input).length) invalid('Supply at least one organization setting.');
    if (qr !== undefined && (!Number.isInteger(qr) || qr < 5 || qr > 30)) invalid('qrIntervalSeconds must be 5 through 30.');
    if (late !== undefined && (!Number.isInteger(late) || late < 0 || late > 2147483647)) {
      invalid('lateAllowanceMinutes must be a nonnegative whole number.');
    }
    if (day !== undefined && (!Number.isInteger(day) || day < 1 || day > 7)) invalid('weeklyExportDay must be 1 through 7.');
    if (time !== undefined) clockTime(time, 'weeklyExportTime');
    const { organization_id: org, organization_code: code } = req.auth.user;
    const data = await transaction(pool, async (db) => {
      const { rows: [old] } = await db.query('SELECT ' + columns
        + ' FROM markora.organization_settings WHERE organization_id = $1 FOR UPDATE', [org]);
      if (!old) missing('Settings');
      const newDay = day ?? old.weeklyExportDay;
      const newTime = time ?? old.weeklyExportTime;
      const scheduleChanged = newDay !== old.weeklyExportDay || newTime !== old.weeklyExportTime;
      if (scheduleChanged) {
        if (newDay == null || newTime == null) invalid('Set both weeklyExportDay and weeklyExportTime first.');
        const { rows: [connection] } = await db.query(`SELECT next_weekly_at FROM markora.dropbox_connections
          WHERE organization_id = $1 FOR UPDATE`, [org]);
        if (connection) {
          const at = now();
          await queueWeekly(db, org, code, {
            ...connection, day: old.weeklyExportDay, time: old.weeklyExportTime,
          }, at);
          await db.query('UPDATE markora.dropbox_connections SET next_weekly_at = $2 WHERE organization_id = $1',
            [org, nextWeeklyAt(at, newDay, newTime)]);
        }
      }
      const { rows: [updated] } = await db.query(`
        UPDATE markora.organization_settings
        SET qr_interval_seconds = COALESCE($2, qr_interval_seconds),
          late_allowance_minutes = COALESCE($3, late_allowance_minutes),
          weekly_export_day = $4, weekly_export_time = $5,
          settings_version = settings_version + 1
        WHERE organization_id = $1 RETURNING ${columns}
      `, [org, qr ?? null, late ?? null, newDay, newTime]);
      return updated;
    });
    return res.json({ data });
  });
  router.use(managementErrors);
  return router;
}
