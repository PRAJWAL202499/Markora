import { Router } from 'express';
import { transaction } from './db.js';
import {
  actorScope, adminRoles, clockTime, effectiveDate, fields, getOutlet, invalid, label, localDate,
  managementErrors, missing, selectedOutlet, sendPage, setVersion, uuid,
} from './management.js';
import { authorize, requireSession } from './session.js';

const timeColumns = 'to_char(v.start_time, \'HH24:MI\') AS "startTime", '
  + 'to_char(v.end_time, \'HH24:MI\') AS "endTime"';
const listSql = 'SELECT s.id, s.outlet_id AS "outletId", s.name, ' + timeColumns + ' FROM markora.shifts s'
  + ' JOIN markora.outlets o ON o.organization_id = s.organization_id AND o.id = s.outlet_id'
  + ' LEFT JOIN markora.shift_versions v ON v.organization_id = s.organization_id AND v.shift_id = s.id'
  + ' AND daterange(v.effective_from, v.effective_to, \'[)\') @> (now() AT TIME ZONE o.timezone)::date'
  + ' WHERE s.organization_id = $1 AND ($2::uuid IS NULL OR s.outlet_id = $2)'
  + ' AND ($3::uuid IS NULL OR s.outlet_id = $3)';

export async function getShift(db, scope, id, lock = false) {
  const { rows: [shift] } = await db.query(
    'SELECT s.*, o.timezone FROM markora.shifts s'
    + ' JOIN markora.outlets o ON o.organization_id = s.organization_id AND o.id = s.outlet_id'
    + ' WHERE s.organization_id = $1 AND ($2::uuid IS NULL OR s.outlet_id = $2) AND s.id = $3'
    + (lock ? ' FOR UPDATE OF s' : ''), [...scope, id],
  );
  if (!shift) missing('Shift');
  return shift;
}

export async function shiftTimesAt(db, org, id, workDate) {
  const { rows: [version] } = await db.query(
    'SELECT ' + timeColumns + ' FROM markora.shift_versions v WHERE organization_id = $1 AND shift_id = $2'
    + ' AND daterange(effective_from, effective_to, \'[)\') @> $3::date', [org, id, workDate],
  );
  return version ?? { startTime: null, endTime: null };
}

function validTimes(body, current = {}) {
  const startTime = clockTime(body.startTime === undefined ? current.startTime : body.startTime, 'startTime');
  const endTime = clockTime(body.endTime === undefined ? current.endTime : body.endTime, 'endTime');
  if (startTime === endTime) invalid('Shift start and end times must differ.');
  return { startTime, endTime };
}

const shiftFields = ['name', 'startTime', 'endTime'];

export function shiftsRouter({ pool, webOrigin }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: adminRoles }));

  router.get('/', async (req, res) => {
    const scope = actorScope(req);
    const outletId = selectedOutlet(req, req.query.outletId);
    if (outletId) await getOutlet(pool, scope, outletId);
    return sendPage(pool, res, req.query, listSql, [...scope, outletId], 'name, id');
  });

  router.post('/', async (req, res) => {
    const body = fields(req.body, ['outletId', ...shiftFields]);
    const times = validTimes(body);
    const name = label(body.name, 'name');
    const outletId = selectedOutlet(req, body.outletId, true);
    const item = await transaction(pool, async (db) => {
      const outlet = await getOutlet(db, actorScope(req), outletId, true);
      const org = outlet.organization_id;
      const { rows: [{ id }] } = await db.query(
        'INSERT INTO markora.shifts (organization_id, outlet_id, name) VALUES ($1, $2, $3) RETURNING id',
        [org, outletId, name],
      );
      await setVersion(db, 'shift_versions', 'shift_id', org, id, localDate(outlet.timezone),
        { start_time: times.startTime, end_time: times.endTime });
      return { id, outletId, name, ...times };
    });
    return res.status(201).json({ data: item });
  });

  router.patch('/:id', async (req, res) => {
    const id = uuid(req.params.id, 'id');
    const body = fields(req.body, [...shiftFields, 'effectiveFrom']);
    const changesTimes = body.startTime !== undefined || body.endTime !== undefined;
    if (!changesTimes && body.name === undefined) invalid('No shift changes supplied.');
    if (!changesTimes && body.effectiveFrom !== undefined) invalid('effectiveFrom requires a shift time change.');
    const item = await transaction(pool, async (db) => {
      const shift = await getShift(db, actorScope(req), id, true);
      const org = shift.organization_id;
      const start = effectiveDate(body.effectiveFrom, localDate(shift.timezone));
      const name = body.name === undefined ? shift.name : label(body.name, 'name');
      let times = await shiftTimesAt(db, org, id, start);
      if (changesTimes) {
        times = validTimes(body, times);
        await setVersion(db, 'shift_versions', 'shift_id', org, id, start,
          { start_time: times.startTime, end_time: times.endTime });
      }
      if (name !== shift.name) {
        await db.query('UPDATE markora.shifts SET name = $3 WHERE organization_id = $1 AND id = $2', [org, id, name]);
      }
      return { id, outletId: shift.outlet_id, name, ...times };
    });
    return res.json({ data: item });
  });

  router.use(managementErrors);
  return router;
}
