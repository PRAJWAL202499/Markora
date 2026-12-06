import { Router } from 'express';
import { attendanceStateAt } from './attendance-rules.js';
import { attendanceColumns, attendanceWithSchedule, markExpired } from './attendance-records.js';
import { resolveAttendanceSchedule } from './attendance-schedule.js';
import { transaction } from './db.js';
import {
  actorScope, adminRoles, conflict, date, fields, getOutlet, invalid, label, localDate,
  ManagementError, managementErrors, missing, selectedOutlet, sendPage, uuid,
} from './management.js';
import { authorize, requireSession, tokenHash } from './session.js';

const credits = { PRESENT: 1, HALF_DAY: 0.5, ABSENT: 0, HOLIDAY_WORKED: 1 };
const statuses = ['NOT_STARTED', 'CHECKED_IN', 'PRESENT', 'HALF_DAY', 'ABSENT', 'INCOMPLETE',
  'EARLY_OUT_PENDING', 'HOLIDAY', 'HOLIDAY_WORK_PENDING', 'HOLIDAY_WORKED'];
export const correctionFields = ['status', 'checkIn', 'checkOut', 'reason'];
export const scopeFilter = `organization_id = $1 AND ($2::uuid IS NULL OR outlet_id = $2)
  AND ($3::uuid IS NULL OR employee_id = $3)`;

export function dateRange(query) {
  const from = query.from === undefined ? null : date(query.from, 'from');
  const to = query.to === undefined ? null : date(query.to, 'to');
  if (from && to && from > to) invalid('from must not follow to.');
  return [from, to];
}

export async function attendanceScope(db, req, filters = req.query) {
  const outlet = selectedOutlet(req, filters.outletId);
  if (outlet) await getOutlet(db, actorScope(req), outlet);
  const scope = [req.auth.user.organization_id, outlet];
  const employeeId = filters.employeeId === undefined ? null : uuid(filters.employeeId, 'employeeId');
  if (employeeId) await scopedEmployee(db, scope, employeeId);
  return [...scope, employeeId];
}

export async function scopedEmployee(db, [org, outlet], employeeId, lock = false) {
  const { rows: [employee] } = await db.query(`
    SELECT e.id, e.organization_id, e.outlet_id, e.full_name, o.timezone FROM markora.employees e
    JOIN markora.outlets o ON (o.organization_id, o.id) = (e.organization_id, e.outlet_id)
    WHERE e.organization_id = $1 AND ($2::uuid IS NULL OR e.outlet_id = $2) AND e.id = $3
    ${lock ? 'FOR UPDATE OF e' : ''}
  `, [org, outlet, employeeId]);
  if (!employee) missing('Employee');
  return employee;
}

function timestamp(value, field) {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) {
    invalid(field + ' must be a UTC ISO timestamp or null.');
  }
  date(value.slice(0, 10), field);
  if (!Number.isFinite(Date.parse(value))) invalid(field + ' must be a valid timestamp.');
  const normalized = new Date(value).toISOString();
  if (normalized.slice(0, 19) !== value.slice(0, 19)) invalid(field + ' must be a valid timestamp.');
  return normalized;
}

export function correctionInput(input) {
  if (typeof input.status !== 'string' || !Object.hasOwn(credits, input.status)) invalid('Invalid correction status.');
  const change = { status: input.status, reason: label(input.reason, 'reason', 500) };
  for (const key of ['checkIn', 'checkOut']) {
    if (Object.hasOwn(input, key)) change[key] = timestamp(input[key], key);
  }
  return change;
}

export async function withAttendanceReceipt(db, actor, operation, requestId, payload, work) {
  const args = [actor.organization_id, actor.id, operation, uuid(requestId, 'requestId')];
  const hash = tokenHash(JSON.stringify(payload));
  // Serialize retries from the same actor without blocking foreign-key checks.
  const user = await db.query(`
    SELECT id FROM markora.users WHERE organization_id = $1 AND id = $2 AND role = $3
    AND outlet_id IS NOT DISTINCT FROM $4::uuid AND active AND NOT must_change_password FOR NO KEY UPDATE
  `, [actor.organization_id, actor.id, actor.role, actor.outlet_id]);
  if (!user.rowCount) throw new ManagementError(403, 'FORBIDDEN', 'This admin session cannot change attendance.');
  const { rows: [receipt] } = await db.query(`
    SELECT payload_hash, outcome FROM markora.request_receipts
    WHERE organization_id = $1 AND actor_id = $2 AND operation = $3 AND request_id = $4
  `, args);
  if (receipt) {
    if (receipt.payload_hash !== hash) conflict('Use a new request ID.', 'REQUEST_ID_CONFLICT');
    return receipt.outcome;
  }
  const data = await work();
  await db.query(`
    INSERT INTO markora.request_receipts (organization_id, actor_id, operation, request_id, payload_hash, outcome)
    VALUES ($1, $2, $3, $4, $5, $6)
  `, [...args, hash, data]);
  return data;
}

export async function correctionTarget(db, employee, workDate, at) {
  if (workDate > localDate(employee.timezone, at)) invalid('workDate cannot be in the future.');
  const ids = [employee.organization_id, employee.outlet_id, employee.id];
  const { rows: [record] } = await db.query(`
    SELECT ${attendanceWithSchedule} FROM markora.attendance
    WHERE organization_id = $1 AND outlet_id = $2 AND employee_id = $3 AND work_date = $4 FOR UPDATE
  `, [...ids, workDate]);
  const schedule = record ?? await resolveAttendanceSchedule(db, {
    organizationId: ids[0], outletId: ids[1], employeeId: ids[2], workDate,
  });
  if (!schedule) conflict('Employee is not eligible for attendance on this date.', 'ATTENDANCE_DATE_INELIGIBLE');
  const { rows: reviews } = await db.query(`
    SELECT id, type FROM markora.reviews WHERE attendance_id = $1 AND state = 'OPEN' ORDER BY id
  `, [record?.id ?? null]);
  return attendanceTarget(employee, schedule, record, reviews, at);
}

export function attendanceTarget(employee, schedule, record, reviews, at) {
  const { workDate, workingDay, scheduledStart, scheduledEnd, checkInDeadline } = record ?? schedule;
  const before = record ?? {
    id: null, employeeId: employee.id, checkIn: null, checkOut: null, late: false,
    workDate, workingDay, scheduledStart, scheduledEnd, checkInDeadline, ...attendanceStateAt(schedule, null, at),
  };
  return { employee, before, reviews };
}

export function correctedValues({ before }, change, at) {
  if (before.workingDay === (change.status === 'HOLIDAY_WORKED')) {
    conflict('The status does not apply to this work date.', 'ATTENDANCE_STATUS_NOT_APPLICABLE');
  }
  const checkIn = Object.hasOwn(change, 'checkIn') ? change.checkIn : before.checkIn?.toISOString() ?? null;
  const checkOut = Object.hasOwn(change, 'checkOut') ? change.checkOut : before.checkOut?.toISOString() ?? null;
  if ((checkIn && new Date(checkIn) > at) || (checkOut && new Date(checkOut) > at)) {
    invalid('Attendance timestamps cannot be in the future.');
  }
  if (checkIn && checkOut && checkOut < checkIn) invalid('checkOut cannot precede checkIn.');
  return { checkIn, checkOut, status: change.status, credit: credits[change.status],
    late: Object.hasOwn(change, 'checkIn') ? Boolean(checkIn && new Date(checkIn) > before.scheduledStart) : before.late };
}

function publicRecord({ scheduledStart, scheduledEnd, checkInDeadline, workingDay, ...data }) {
  return data;
}

export async function applyCorrections(db, actor, targets, change, at) {
  const changed = new Map();
  const records = new Map();
  for (const target of targets) {
    const { before, employee, reviews } = target;
    const values = correctedValues(target, change, at);
    const timestampsUnchanged = ['checkIn', 'checkOut'].every((key) => values[key] === (before[key]?.toISOString() ?? null));
    if (before.id && !reviews.length && before.status === values.status && before.credit === values.credit
        && before.late === values.late && timestampsUnchanged) {
      records.set(employee.id, publicRecord(before));
      continue;
    }
    changed.set(employee.id, { before, next: { ...before, ...values, outletId: employee.outlet_id,
      snapshot: { workingDay: before.workingDay, timezone: employee.timezone } } });
  }
  if (!changed.size) return { records, updatedCount: 0 };
  const { rows: after } = await db.query(`
    INSERT INTO markora.attendance (organization_id, outlet_id, employee_id, work_date,
      check_in, check_out, status, late, credit, scheduled_start, scheduled_end, cutoff_at, applied_schedule_snapshot)
    SELECT $1, "outletId", "employeeId", "workDate", "checkIn", "checkOut", status, late, credit,
      "scheduledStart", "scheduledEnd", "checkInDeadline", snapshot
    FROM jsonb_to_recordset($2::jsonb) AS changes("outletId" uuid, "employeeId" uuid, "workDate" date,
      "checkIn" timestamptz, "checkOut" timestamptz, status text, late boolean, credit numeric,
      "scheduledStart" timestamptz, "scheduledEnd" timestamptz, "checkInDeadline" timestamptz, snapshot jsonb)
    ON CONFLICT (employee_id, work_date) DO UPDATE SET check_in = EXCLUDED.check_in,
      check_out = EXCLUDED.check_out, status = EXCLUDED.status, late = EXCLUDED.late, credit = EXCLUDED.credit
    RETURNING ${attendanceWithSchedule}
  `, [actor.organization_id, JSON.stringify([...changed.values()].map(({ next }) => next))]);
  const audit = after.map((record) => {
    const { before, next } = changed.get(record.employeeId);
    records.set(record.employeeId, publicRecord(record));
    return { outlet: next.outletId, employee: record.employeeId, attendance: record.id,
      workDate: record.workDate, before, after: record };
  });
  await db.query(`
    INSERT INTO markora.attendance_audit_logs (organization_id, outlet_id, employee_id, work_date,
      attendance_id, actor_user_id, before_json, after_json, reason, created_at)
    SELECT $1, outlet, employee, "workDate", attendance, $2, "before", "after", $3, $4
    FROM jsonb_to_recordset($5::jsonb) AS entries(outlet uuid, employee uuid, "workDate" date,
      attendance uuid, "before" jsonb, "after" jsonb)
  `, [actor.organization_id, actor.id, change.reason, at, JSON.stringify(audit)]);
  // Scheduling takes this lock before creating jobs. A new job either sees this
  // committed correction in its CSV or is included in the refresh below.
  await db.query('SELECT 1 FROM markora.organization_settings WHERE organization_id = $1 FOR SHARE',
    [actor.organization_id]);
  await db.query(`
    WITH affected AS (
      SELECT id FROM markora.export_jobs j WHERE organization_id = $1
        AND EXISTS (SELECT 1 FROM unnest($2::date[]) AS changed(work_date)
          WHERE changed.work_date BETWEEN j.period_start AND j.period_end)
      ORDER BY id FOR UPDATE
    )
    UPDATE markora.export_jobs j SET revision = j.revision + 1, status = 'QUEUED',
      due_at = CASE WHEN j.status = 'QUEUED' THEN j.due_at ELSE $3 END, last_error = NULL
    FROM affected WHERE j.id = affected.id
  `, [actor.organization_id, [...new Set(after.map(({ workDate }) => workDate))], at]);
  await db.query(`
    UPDATE markora.reviews SET state = 'RESOLVED', resolved_at = $2, resolved_by = $3
    WHERE attendance_id = ANY($1::uuid[]) AND state = 'OPEN'
  `, [after.map(({ id }) => id), at, actor.id]);
  return { records, updatedCount: after.length };
}

export function adminAttendanceRouter({ pool, webOrigin, now }) {
  const router = Router();
  const admin = [requireSession(pool, webOrigin), authorize({ roles: adminRoles }), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  }];
  router.get('/attendance', admin, async (req, res) => {
    const scope = await attendanceScope(pool, req);
    const range = dateRange(req.query);
    const { status } = req.query;
    if (status !== undefined && !statuses.includes(status)) invalid('Invalid attendance status.');
    await markExpired(pool, scope, now());
    return sendPage(pool, res, req.query, `SELECT ${attendanceColumns}, outlet_id AS "outletId"
      FROM markora.attendance WHERE ${scopeFilter} AND ($4::date IS NULL OR work_date >= $4)
      AND ($5::date IS NULL OR work_date <= $5) AND ($6::text IS NULL OR status = $6)`,
    [...scope, ...range, status ?? null], '"workDate" DESC, id');
  });

  router.get('/attendance/audit', admin, async (req, res) => {
    const scope = await attendanceScope(pool, req);
    return sendPage(pool, res, req.query, `SELECT id, outlet_id AS "outletId", employee_id AS "employeeId",
      attendance_id AS "attendanceId", work_date::text AS "workDate", actor_user_id AS "actorUserId",
      before_json AS "before", after_json AS "after", reason, created_at AS "createdAt"
      FROM markora.attendance_audit_logs WHERE ${scopeFilter}
      AND ($4::date IS NULL OR work_date >= $4) AND ($5::date IS NULL OR work_date <= $5)`,
    [...scope, ...dateRange(req.query)], '"createdAt" DESC, id');
  });

  router.get('/reviews', admin, async (req, res) => {
    const scope = await attendanceScope(pool, req);
    const { type, status } = req.query;
    if (type !== undefined && !['EARLY_OUT', 'MISSING_OUT', 'HOLIDAY_WORK', 'DEVICE_APPROVAL'].includes(type)) {
      invalid('Invalid review type.');
    }
    if (status !== undefined && !['OPEN', 'RESOLVED'].includes(status)) invalid('Invalid review status.');
    await markExpired(pool, scope, now());
    return sendPage(pool, res, req.query, `
      SELECT id, outlet_id AS "outletId", employee_id AS "employeeId", attendance_id AS "attendanceId",
        device_id AS "deviceId", type, state AS status, created_at AS "createdAt", resolved_at AS "resolvedAt",
        resolved_by AS "resolvedBy", work_date::text AS "workDate"
      FROM (
        SELECT r.*, NULL::uuid AS device_id, a.work_date FROM markora.reviews r
        JOIN markora.attendance a ON a.id = r.attendance_id
        UNION ALL
        SELECT d.id, d.organization_id, e.outlet_id, e.id, NULL, 'DEVICE_APPROVAL',
          CASE WHEN d.status = 'PENDING' THEN 'OPEN' ELSE 'RESOLVED' END, d.created_at,
          COALESCE(d.approved_at, d.revoked_at), COALESCE(d.approved_by, d.revoked_by), d.id, NULL
        FROM markora.employee_devices d JOIN markora.employees e
          ON (e.organization_id, e.id) = (d.organization_id, d.employee_id)
      ) issues WHERE ${scopeFilter} AND ($4::text IS NULL OR type = $4) AND ($5::text IS NULL OR state = $5)
    `, [...scope, type ?? null, status ?? null], '"createdAt" DESC, id');
  });

  async function correct(req, res, reviewId) {
    const input = fields(req.body, [...correctionFields, 'requestId']);
    const change = correctionInput(input);
    const actor = req.auth.user;
    const scope = actorScope(req);
    const location = reviewId ? { reviewId } : {
      employeeId: uuid(req.params.employeeId, 'employeeId'), workDate: date(req.params.workDate, 'workDate'),
    };
    const data = await transaction(pool, (db) => withAttendanceReceipt(db, actor, 'ATTENDANCE_CORRECTION',
      input.requestId, { ...location, ...change }, async () => {
        let { employeeId, workDate } = location;
        if (reviewId) {
          const { rows: [review] } = await db.query(`
            SELECT r.employee_id AS "employeeId", a.work_date::text AS "workDate"
            FROM markora.reviews r JOIN markora.attendance a ON a.id = r.attendance_id
            WHERE r.organization_id = $1 AND ($2::uuid IS NULL OR r.outlet_id = $2) AND r.id = $3
          `, [...scope, reviewId]);
          if (!review) missing('Attendance review');
          ({ employeeId, workDate } = review);
        }
        const employee = await scopedEmployee(db, scope, employeeId, true);
        const at = now();
        await markExpired(db, [actor.organization_id, employee.outlet_id, employee.id], at);
        const target = await correctionTarget(db, employee, workDate, at);
        if (reviewId && !target.reviews.some(({ id }) => id === reviewId)) conflict('This review is already resolved.');
        const { records } = await applyCorrections(db, actor, [target], change, at);
        return records.get(employee.id);
      }));
    return res.json({ data });
  }

  router.patch('/attendance/:employeeId/:workDate', admin, (req, res) => correct(req, res));
  router.post('/reviews/:id/resolve', admin, (req, res) => correct(req, res, uuid(req.params.id, 'reviewId')));
  router.use(managementErrors);
  return router;
}
