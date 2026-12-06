import { Router } from 'express';
import { transaction } from './db.js';
import {
  actorScope, adminRoles, clockTime, conflict, date, effectiveDate, fields, getOutlet,
  invalid, label, localDate, managementErrors, missing, ownerRoles, sendPage, setVersion, uuid,
} from './management.js';
import { authorize, requireSession } from './session.js';

const scheduleColumns = 'to_char(s.opening_time, \'HH24:MI\') AS "openingTime", '
  + 'to_char(s.closing_time, \'HH24:MI\') AS "closingTime", s.working_days AS "workingDays"';
const listSql = 'SELECT o.id, o.name, o.timezone, ' + scheduleColumns + ' FROM markora.outlets o'
  + ' LEFT JOIN markora.outlet_schedules s ON s.organization_id = o.organization_id AND s.outlet_id = o.id'
  + ' AND daterange(s.effective_from, s.effective_to, \'[)\') @> (now() AT TIME ZONE o.timezone)::date'
  + ' WHERE o.organization_id = $1 AND ($2::uuid IS NULL OR o.id = $2)'
  + ' AND ($3::text IS NULL OR strpos(lower(o.name), lower($3)) > 0)';
const scheduleFields = ['openingTime', 'closingTime', 'workingDays'];
const outletFields = ['name', 'timezone', ...scheduleFields];

function timezone(value) {
  const name = label(value, 'timezone', 80);
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    if (/^[+-]/.test(name)) invalid('timezone must be a supported IANA time zone.');
  } catch {
    invalid('timezone must be a supported IANA time zone.');
  }
  return name;
}

function scheduleValues(body, current = {}) {
  const openingTime = clockTime(Object.hasOwn(body, 'openingTime') ? body.openingTime : current.openingTime, 'openingTime');
  const closingTime = clockTime(Object.hasOwn(body, 'closingTime') ? body.closingTime : current.closingTime, 'closingTime');
  const days = Object.hasOwn(body, 'workingDays') ? body.workingDays : current.workingDays;
  if (openingTime === closingTime) invalid('Opening and closing times must differ.');
  if (!Array.isArray(days) || days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
      || new Set(days).size !== days.length) invalid('workingDays must contain unique ISO weekdays.');
  return { opening_time: openingTime, closing_time: closingTime, working_days: [...days].sort() };
}

async function scheduleAt(db, outlet, workDate) {
  const { rows: [schedule] } = await db.query(
    'SELECT ' + scheduleColumns + ' FROM markora.outlet_schedules s'
    + ' WHERE s.organization_id = $1 AND s.outlet_id = $2'
    + ' AND daterange(s.effective_from, s.effective_to, \'[)\') @> $3::date',
    [outlet.organization_id, outlet.id, workDate],
  );
  return schedule ?? { openingTime: null, closingTime: null, workingDays: null };
}

function publicOutlet(outlet, schedule) {
  return { id: outlet.id, name: outlet.name, timezone: outlet.timezone, ...schedule };
}

export function outletsRouter({ pool, webOrigin }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: adminRoles }));
  const owner = authorize({ roles: ownerRoles });

  router.get('/', async (req, res) => {
    const search = req.query.search === undefined || req.query.search === ''
      ? null : label(req.query.search, 'search');
    return sendPage(pool, res, req.query, listSql, [...actorScope(req), search], 'name, id');
  });

  router.post('/', owner, async (req, res) => {
    const body = fields(req.body, outletFields);
    const name = label(body.name, 'name');
    const zone = timezone(body.timezone);
    const values = scheduleValues(body);
    const [org] = actorScope(req);
    const item = await transaction(pool, async (db) => {
      const { rows: [outlet] } = await db.query(
        'INSERT INTO markora.outlets (organization_id, name, timezone) VALUES ($1, $2, $3) RETURNING *',
        [org, name, zone],
      );
      const start = localDate(zone);
      await setVersion(db, 'outlet_schedules', 'outlet_id', org, outlet.id, start, values);
      return publicOutlet(outlet, await scheduleAt(db, outlet, start));
    });
    return res.status(201).json({ data: item });
  });

  router.patch('/:id', owner, async (req, res) => {
    const id = uuid(req.params.id, 'id');
    const body = fields(req.body, [...outletFields, 'effectiveFrom']);
    const changesSchedule = scheduleFields.some((field) => Object.hasOwn(body, field));
    if (!outletFields.some((field) => Object.hasOwn(body, field))) invalid('No outlet changes supplied.');
    if (body.effectiveFrom !== undefined && !changesSchedule) invalid('effectiveFrom requires a schedule change.');
    const item = await transaction(pool, async (db) => {
      const outlet = await getOutlet(db, actorScope(req), id, true);
      const name = body.name === undefined ? outlet.name : label(body.name, 'name');
      const zone = body.timezone === undefined ? outlet.timezone : timezone(body.timezone);
      const start = effectiveDate(body.effectiveFrom, localDate(zone));
      if (changesSchedule) {
        const values = scheduleValues(body, await scheduleAt(db, outlet, start));
        await setVersion(db, 'outlet_schedules', 'outlet_id', outlet.organization_id, id, start, values);
      }
      if (name !== outlet.name || zone !== outlet.timezone) {
        await db.query('UPDATE markora.outlets SET name = $3, timezone = $4 WHERE organization_id = $1 AND id = $2',
          [outlet.organization_id, id, name, zone]);
      }
      return publicOutlet({ ...outlet, name, timezone: zone }, await scheduleAt(db, outlet, start));
    });
    return res.json({ data: item });
  });

  router.get('/:id/holidays', async (req, res) => {
    const outlet = await getOutlet(pool, actorScope(req), uuid(req.params.id, 'id'));
    const from = req.query.from === undefined ? null : date(req.query.from, 'from');
    const to = req.query.to === undefined ? null : date(req.query.to, 'to');
    if (from && to && from > to) invalid('from must not follow to.');
    const { rows } = await pool.query(
      'SELECT id, work_date::text AS "workDate", name FROM markora.outlet_holidays'
      + ' WHERE organization_id = $1 AND outlet_id = $2'
      + ' AND ($3::date IS NULL OR work_date >= $3) AND ($4::date IS NULL OR work_date <= $4) ORDER BY work_date',
      [outlet.organization_id, outlet.id, from, to],
    );
    return res.json({ data: rows });
  });

  router.post('/:id/holidays', owner, async (req, res) => {
    const { workDate, name } = fields(req.body, ['workDate', 'name']);
    const day = date(workDate, 'workDate');
    const holidayName = label(name, 'name');
    const item = await transaction(pool, async (db) => {
      const outlet = await getOutlet(db, actorScope(req), uuid(req.params.id, 'id'), true);
      if (day < localDate(outlet.timezone)) conflict('Past holidays cannot be changed.');
      const { rows: [holiday] } = await db.query(
        'INSERT INTO markora.outlet_holidays (organization_id, outlet_id, work_date, name) VALUES ($1, $2, $3, $4)'
        + ' ON CONFLICT (outlet_id, work_date) DO NOTHING RETURNING id, work_date::text AS "workDate", name',
        [outlet.organization_id, outlet.id, day, holidayName],
      );
      if (!holiday) conflict('This outlet already has a holiday on that date.');
      return holiday;
    });
    return res.status(201).json({ data: item });
  });

  router.delete('/:id/holidays/:holidayId', owner, async (req, res) => {
    const holidayId = uuid(req.params.holidayId, 'holidayId');
    await transaction(pool, async (db) => {
      const outlet = await getOutlet(db, actorScope(req), uuid(req.params.id, 'id'), true);
      const ids = [outlet.organization_id, outlet.id, holidayId];
      const where = ' WHERE organization_id = $1 AND outlet_id = $2 AND id = $3';
      const { rows: [holiday] } = await db.query(
        'SELECT work_date::text FROM markora.outlet_holidays' + where + ' FOR UPDATE', ids,
      );
      if (!holiday) missing('Holiday');
      if (holiday.work_date < localDate(outlet.timezone)) conflict('Past holidays cannot be changed.');
      await db.query('DELETE FROM markora.outlet_holidays' + where, ids);
    });
    return res.json({ data: { ok: true } });
  });

  router.use(managementErrors);
  return router;
}
