import { Router } from 'express';
import {
  applyCorrections, attendanceTarget, correctedValues, correctionInput, withAttendanceReceipt,
} from './admin-attendance.js';
import { attendanceWithSchedule } from './attendance-records.js';
import { resolveAttendanceScheduleRows } from './attendance-schedule.js';
import { transaction } from './db.js';
import {
  actorScope, adminRoles, conflict, date, fields, getOutlet, invalid, localDate,
  ManagementError, managementErrors, missing, selectedOutlet, uuid,
} from './management.js';
import { authorize, requireSession, tokenHash } from './session.js';

const type = 'ATTENDANCE';
const previewLifetimeMs = 15 * 60_000;

async function bulkTargets(db, scope, outlet, workDate, employeeIds, shiftId, at, lock = false) {
  const { rows: employees } = await db.query(`
    SELECT e.id, e.outlet_id, e.full_name, o.timezone
    FROM markora.employees e JOIN markora.outlets o ON (o.organization_id, o.id) = (e.organization_id, e.outlet_id)
    WHERE e.organization_id = $1 AND e.outlet_id = $2 AND ($3::uuid[] IS NULL OR e.id = ANY($3))
    ORDER BY e.id ${lock ? 'FOR UPDATE OF e' : ''}
  `, [...scope, employeeIds]);
  const ids = employees.map(({ id }) => id);
  const schedules = await resolveAttendanceScheduleRows(db, {
    organizationId: scope[0], outletId: outlet, employeeIds: ids, workDates: [workDate],
  });
  const scheduleByEmployee = new Map(schedules.filter((schedule) => !shiftId || schedule.shiftId === shiftId)
    .map((schedule) => [schedule.employeeId, schedule]));
  const { rows: records } = await db.query(`
    SELECT ${attendanceWithSchedule} FROM markora.attendance
    WHERE organization_id = $1 AND outlet_id = $2 AND employee_id = ANY($3::uuid[]) AND work_date = $4
    ORDER BY employee_id ${lock ? 'FOR UPDATE' : ''}
  `, [...scope, ids, workDate]);
  const recordByEmployee = new Map(records.map((record) => [record.employeeId, record]));
  const { rows: reviewRows } = await db.query(`
    SELECT attendance_id, jsonb_agg(jsonb_build_object('id', id, 'type', type) ORDER BY id) AS reviews
    FROM markora.reviews WHERE attendance_id = ANY($1::uuid[]) AND state = 'OPEN' GROUP BY attendance_id
  `, [records.map(({ id }) => id)]);
  const reviewsByRecord = new Map(reviewRows.map((row) => [row.attendance_id, row.reviews]));

  return new Map(employees.map((employee) => {
    const schedule = scheduleByEmployee.get(employee.id);
    const record = recordByEmployee.get(employee.id);
    const target = schedule ? attendanceTarget(employee, schedule, record, reviewsByRecord.get(record?.id) ?? [], at) : null;
    return [employee.id, target];
  }));
}

function checkTarget(target, change, at) {
  if (!target) conflict('Employee is not eligible for the selected work date and shift.', 'ATTENDANCE_DATE_INELIGIBLE');
  if (['CHECKED_IN', 'INCOMPLETE', 'EARLY_OUT_PENDING'].includes(target.before.status)
      || target.reviews.some(({ type }) => type === 'EARLY_OUT' || type === 'MISSING_OUT')) {
    conflict('Review an outstanding checkout individually.', 'ATTENDANCE_CHECKOUT_REVIEW_REQUIRED');
  }
  correctedValues(target, change, at);
}

function fingerprint({ before, reviews }) {
  // An unrecorded day can pass its cutoff while the preview is open without a concurrent edit.
  return tokenHash(JSON.stringify({ before: before.id ? before : { ...before, status: null, credit: null }, reviews }));
}

function failure(employeeId, error) {
  if (!(error instanceof ManagementError)) throw error;
  return { employeeId, code: error.code, message: error.message };
}

export function attendanceBulkRouter({ pool, webOrigin, now }) {
  const router = Router();
  const admin = [requireSession(pool, webOrigin), authorize({ roles: adminRoles })];

  router.post('/attendance/bulk/preview', admin, async (req, res) => {
    const input = fields(req.body, ['workDate', 'outletId', 'shiftId', 'employeeIds', 'selectAll', 'status', 'reason',
      'checkIn', 'checkOut']);
    if (Object.hasOwn(input, 'checkIn') || Object.hasOwn(input, 'checkOut')) {
      invalid('Use individual corrections to change punch times. Bulk marking preserves them.');
    }
    const change = correctionInput(input);
    const workDate = date(input.workDate, 'workDate');
    const outletId = selectedOutlet(req, input.outletId, true);
    const shiftId = input.shiftId === undefined ? null : uuid(input.shiftId, 'shiftId');
    const all = input.selectAll === true;
    if (all ? input.employeeIds !== undefined : input.selectAll !== undefined || !Array.isArray(input.employeeIds)
        || !input.employeeIds.length) invalid('Provide employeeIds or selectAll: true.');
    const employeeIds = all ? null : input.employeeIds.map((id) => uuid(id, 'employeeIds'));
    if (employeeIds && new Set(employeeIds).size !== employeeIds.length) invalid('Employee IDs must be unique.');
    const actor = req.auth.user;
    const scope = [actor.organization_id, outletId];
    const at = now();
    const data = await transaction(pool, async (db) => {
      const outlet = await getOutlet(db, actorScope(req), outletId);
      if (workDate > localDate(outlet.timezone, at)) invalid('workDate cannot be in the future.');
      if (shiftId) {
        const found = await db.query('SELECT 1 FROM markora.shifts WHERE organization_id = $1 AND outlet_id = $2 AND id = $3',
          [...scope, shiftId]);
        if (!found.rowCount) missing('Shift');
      }
      const targets = await bulkTargets(db, scope, outletId, workDate, employeeIds, shiftId, at);
      if (employeeIds && targets.size !== employeeIds.length) missing('Employee');
      const items = [];
      const conflicts = [];
      const eligible = [];
      for (const [employeeId, target] of targets) {
        if (all && !target) continue;
        if (target) items.push({ ...target.before, fullName: target.employee.full_name });
        try {
          checkTarget(target, change, at);
          eligible.push({ employeeId, fingerprint: fingerprint(target) });
        } catch (error) {
          conflicts.push(failure(employeeId, error));
        }
      }
      const payload = { outletId, shiftId, workDate, change, eligible };
      const { rows: [{ id: previewId }] } = await db.query(`
        INSERT INTO markora.bulk_previews (organization_id, actor_id, type, validated_payload, expires_at)
        VALUES ($1,$2,$3,$4,$5) RETURNING id
      `, [actor.organization_id, actor.id, type, payload, new Date(+at + previewLifetimeMs)]);
      return { previewId, eligibleCount: eligible.length, conflicts, items };
    });
    return res.json({ data });
  });

  router.post('/attendance/bulk/confirm', admin, async (req, res) => {
    const input = fields(req.body, ['previewId', 'requestId']);
    const previewId = uuid(input.previewId, 'previewId');
    const actor = req.auth.user;
    const data = await transaction(pool, (db) => withAttendanceReceipt(db, actor, 'ATTENDANCE_BULK_CONFIRM',
      input.requestId, { previewId }, async () => {
        const { rows: [preview] } = await db.query(`
          SELECT validated_payload, expires_at, consumed_at FROM markora.bulk_previews
          WHERE organization_id = $1 AND actor_id = $2 AND type = $3 AND id = $4 FOR UPDATE
        `, [actor.organization_id, actor.id, type, previewId]);
        if (!preview) missing('Bulk preview');
        const at = now();
        if (preview.consumed_at || preview.expires_at <= at) conflict('Create a new bulk preview before confirming.');
        const { outletId, shiftId, workDate, change, eligible } = preview.validated_payload;
        await getOutlet(db, actorScope(req), outletId);
        const targets = await bulkTargets(db, [actor.organization_id, outletId], outletId, workDate,
          eligible.map(({ employeeId }) => employeeId), shiftId, at, true);
        const valid = [];
        const failed = [];
        for (const entry of eligible) {
          const target = targets.get(entry.employeeId);
          try {
            checkTarget(target, change, at);
            if (fingerprint(target) !== entry.fingerprint) {
              conflict('Attendance changed after the preview.', 'ATTENDANCE_PREVIEW_STALE');
            }
            valid.push(target);
          } catch (error) {
            failed.push(failure(entry.employeeId, error));
          }
        }
        const { updatedCount } = await applyCorrections(db, actor, valid, change, at);
        await db.query('UPDATE markora.bulk_previews SET consumed_at = $2 WHERE id = $1', [previewId, at]);
        return { updatedCount, failed };
      }));
    return res.json({ data });
  });

  router.use(managementErrors);
  return router;
}
