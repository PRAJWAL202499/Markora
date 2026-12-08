import { Router } from 'express';
import { transaction } from './db.js';
import {
  actorScope, adminRoles, clockTime, conflict, effectiveDate, fields, getOutlet, invalid,
  label, localDate, managementErrors, missing, ownerRoles, selectedOutlet, sendPage, setVersion, uuid, validateFullName,
} from './management.js';
import { generateTemporaryPassword } from './passwords.js';
import { authorize, requireSession } from './session.js';
import { employeeImportRoutes } from './employee-import.js';
import { getShift, shiftTimesAt } from './shifts.js';
import {
  createEmployees, creationTarget, recordOutcome, requestIdentifier, reserveRequest,
} from './employee-creation.js';

const employeeSql = 'SELECT e.id, e.employee_code AS "employeeCode", e.full_name AS "fullName", u.username,'
  + ' e.outlet_id AS "outletId", a.shift_id AS "shiftId", u.active,'
  + ' COALESCE((SELECT d.status FROM markora.employee_devices d'
  + ' WHERE (d.organization_id, d.employee_id) = (e.organization_id, e.id)'
  + ' ORDER BY CASE d.status WHEN \'APPROVED\' THEN 1 WHEN \'PENDING\' THEN 2 ELSE 3 END LIMIT 1),'
  + ' \'PENDING\') AS "deviceStatus",'
  + ' to_char(a.start_time_override, \'HH24:MI\') AS "startTimeOverride",'
  + ' to_char(a.end_time_override, \'HH24:MI\') AS "endTimeOverride"'
  + ' FROM markora.employees e'
  + ' JOIN markora.users u ON u.organization_id = e.organization_id AND u.id = e.user_id'
  + ' JOIN markora.outlets o ON o.organization_id = e.organization_id AND o.id = e.outlet_id'
  + ' LEFT JOIN markora.shift_assignments a ON a.organization_id = e.organization_id AND a.employee_id = e.id'
  + ' AND daterange(a.effective_from, a.effective_to, \'[)\') @> COALESCE($3::date, (now() AT TIME ZONE o.timezone)::date)'
  + ' WHERE e.organization_id = $1 AND ($2::uuid IS NULL OR e.outlet_id = $2) AND u.deleted_at IS NULL';
const listSql = employeeSql + ' AND ($4::uuid IS NULL OR e.outlet_id = $4)'
  + ' AND ($5::uuid IS NULL OR a.shift_id = $5) AND ($6::boolean IS NULL OR u.active = $6)'
  + ' AND ($7::text IS NULL OR strpos(lower(e.full_name), lower($7)) > 0'
  + ' OR strpos(lower(u.username), lower($7)) > 0 OR strpos(lower(e.employee_code), lower($7)) > 0)';
const assignmentFields = ['shiftId', 'startTimeOverride', 'endTimeOverride'];
const manualOperation = 'EMPLOYEE_CREATE';

async function employeeForUpdate(db, scope, id) {
  const { rows: [employee] } = await db.query(
    'SELECT e.*, u.active, o.timezone FROM markora.employees e'
    + ' JOIN markora.users u ON u.organization_id = e.organization_id AND u.id = e.user_id'
    + ' JOIN markora.outlets o ON o.organization_id = e.organization_id AND o.id = e.outlet_id'
    + ' WHERE e.organization_id = $1 AND ($2::uuid IS NULL OR e.outlet_id = $2)'
    + ' AND u.deleted_at IS NULL AND e.id = $3 FOR UPDATE OF e, u',
    [...scope, id],
  );
  if (!employee) missing('Employee');
  return employee;
}

async function readEmployee(db, scope, id, day = null) {
  const { rows: [employee] } = await db.query(employeeSql + ' AND e.id = $4', [...scope, day, id]);
  return employee;
}

function override(value, previous, field) {
  if (value === undefined) return previous ?? null;
  return value === null ? null : clockTime(value, field);
}

async function changeAssignment(db, scope, employee, body, start) {
  const current = await readEmployee(db, scope, employee.id, start);
  const shiftId = body.shiftId === undefined ? current.shiftId : uuid(body.shiftId, 'shiftId');
  if (!shiftId) invalid('An assigned shift is required for working-hour overrides.');
  await getShift(db, [employee.organization_id, employee.outlet_id], shiftId);
  const times = await shiftTimesAt(db, employee.organization_id, shiftId, start);
  if (times.startTime === null) conflict('The selected shift has no schedule on effectiveFrom.');
  const startOverride = override(body.startTimeOverride, current.startTimeOverride, 'startTimeOverride');
  const endOverride = override(body.endTimeOverride, current.endTimeOverride, 'endTimeOverride');
  if ((startOverride ?? times.startTime) === (endOverride ?? times.endTime)) {
    invalid('Employee start and end times must differ.');
  }
  await setVersion(db, 'shift_assignments', 'employee_id', employee.organization_id, employee.id, start, {
    outlet_id: employee.outlet_id, shift_id: shiftId,
    start_time_override: startOverride, end_time_override: endOverride,
  });
}

async function changeActive(db, employee, active) {
  const { organization_id: org, id, user_id: userId, timezone } = employee;
  const today = localDate(timezone);
  await db.query(
    'UPDATE markora.users SET active = $3 WHERE organization_id = $1 AND id = $2',
    [org, userId, active],
  );
  if (!active) {
    // Keep the current work date eligible for reporting, including any attendance already recorded.
    await db.query(
      'UPDATE markora.employee_active_periods SET active_to = GREATEST(active_from, $3::date) + 1'
      + ' WHERE organization_id = $1 AND employee_id = $2 AND active_to IS NULL', [org, id, today],
    );
    return;
  }
  const reopened = await db.query(
    'UPDATE markora.employee_active_periods SET active_to = NULL'
    + ' WHERE organization_id = $1 AND employee_id = $2 AND active_to >= $3'
    + ' AND active_from = (SELECT max(active_from) FROM markora.employee_active_periods'
    + ' WHERE organization_id = $1 AND employee_id = $2)', [org, id, today],
  );
  if (!reopened.rowCount) {
    await db.query('INSERT INTO markora.employee_active_periods (organization_id, employee_id, active_from)'
      + ' VALUES ($1, $2, $3)', [org, id, today]);
  }
}

export function employeesRouter({ pool, webOrigin }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: adminRoles }));
  employeeImportRoutes(router, pool);

  router.get('/', async (req, res) => {
    const scope = actorScope(req);
    const outletId = selectedOutlet(req, req.query.outletId);
    if (outletId) await getOutlet(pool, scope, outletId);
    const shiftId = req.query.shiftId === undefined ? null : uuid(req.query.shiftId, 'shiftId');
    if (shiftId) await getShift(pool, [scope[0], outletId], shiftId);
    const { active } = req.query;
    if (active !== undefined && active !== 'true' && active !== 'false') invalid('active must be true or false.');
    const search = req.query.search === undefined || req.query.search === ''
      ? null : label(req.query.search, 'search');
    return sendPage(pool, res, req.query, listSql,
      [...scope, null, outletId, shiftId, active ?? null, search], '"fullName", id');
  });

  router.post('/', async (req, res) => {
    const body = fields(req.body, ['fullName', 'outletId', 'shiftId', 'requestId']);
    const outletId = selectedOutlet(req, body.outletId, true);
    const shiftId = uuid(body.shiftId, 'shiftId');
    const fullName = validateFullName(body.fullName);
    const requestId = requestIdentifier(body.requestId);
    const actor = req.auth.user;
    const scope = actorScope(req);
    await creationTarget(pool, scope, outletId, shiftId);
    const password = await generateTemporaryPassword();
    const result = await transaction(pool, async (db) => {
      await reserveRequest(db, actor, manualOperation, requestId, [outletId, shiftId, fullName]);
      const target = await creationTarget(db, scope, outletId, shiftId);
      const [created] = await createEmployees(db, target, [{ fullName, ...password }]);
      await recordOutcome(db, actor, manualOperation, requestId, { employeeId: created.employee.id });
      return created;
    });
    return res.status(201).set('Cache-Control', 'no-store').json({ data: result });
  });

  router.patch('/:id', async (req, res) => {
    const id = uuid(req.params.id, 'id');
    const body = fields(req.body, ['fullName', ...assignmentFields, 'effectiveFrom']);
    const changesAssignment = assignmentFields.some((field) => Object.hasOwn(body, field));
    const fullName = body.fullName === undefined ? undefined : validateFullName(body.fullName);
    if (!changesAssignment && fullName === undefined) invalid('No employee changes supplied.');
    if (!changesAssignment && body.effectiveFrom !== undefined) invalid('effectiveFrom requires an assignment change.');
    const scope = actorScope(req);
    const result = await transaction(pool, async (db) => {
      const employee = await employeeForUpdate(db, scope, id);
      const start = effectiveDate(body.effectiveFrom, localDate(employee.timezone));
      if (changesAssignment) await changeAssignment(db, scope, employee, body, start);
      if (fullName !== undefined) {
        await db.query('UPDATE markora.employees SET full_name = $3 WHERE organization_id = $1 AND id = $2',
          [employee.organization_id, id, fullName]);
      }
      return readEmployee(db, scope, id, start);
    });
    return res.json({ data: result });
  });

  for (const [action, active] of [['deactivate', false], ['reactivate', true]]) {
    router.post('/:id/' + action, async (req, res) => {
      const id = uuid(req.params.id, 'id');
      const scope = actorScope(req);
      const body = fields(req.body ?? {}, active ? [] : ['reason']);
      if (!active) label(body.reason, 'reason', 500);
      const result = await transaction(pool, async (db) => {
        const employee = await employeeForUpdate(db, scope, id);
        if (employee.active !== active) await changeActive(db, employee, active);
        return readEmployee(db, scope, id);
      });
      return res.json({ data: result });
    });
  }

  router.delete('/:id', authorize({ roles: ownerRoles }), async (req, res) => {
    fields(req.body ?? {}, []);
    const id = uuid(req.params.id, 'id');
    const scope = actorScope(req);
    await transaction(pool, async (db) => {
      const employee = await employeeForUpdate(db, scope, id);
      if (employee.active) await changeActive(db, employee, false);
      await db.query('UPDATE markora.users SET deleted_at = clock_timestamp() WHERE organization_id = $1 AND id = $2',
        [employee.organization_id, employee.user_id]);
      await db.query(`
        UPDATE markora.employee_devices SET status = 'REVOKED', revoked_at = clock_timestamp(),
          revoked_by = $3, revoke_reason = 'Employee account deleted'
        WHERE organization_id = $1 AND employee_id = $2 AND status <> 'REVOKED'
      `, [employee.organization_id, id, req.auth.user.id]);
    });
    return res.json({ data: { ok: true } });
  });

  router.post('/:id/reset-password', async (req, res) => {
    fields(req.body ?? {}, []);
    const id = uuid(req.params.id, 'id');
    const scope = actorScope(req);
    const visible = await readEmployee(pool, scope, id);
    if (!visible) missing('Employee');
    const { temporaryPassword, passwordHash } = await generateTemporaryPassword();
    await transaction(pool, async (db) => {
      const employee = await employeeForUpdate(db, scope, id);
      await db.query(
        'UPDATE markora.users SET password_hash = $3, must_change_password = true WHERE organization_id = $1 AND id = $2',
        [employee.organization_id, employee.user_id, passwordHash],
      );
    });
    return res.set('Cache-Control', 'no-store').json({ data: { temporaryPassword } });
  });

  router.use(managementErrors);
  return router;
}
