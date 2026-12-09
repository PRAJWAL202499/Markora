import { Router } from 'express';
import { attendanceScope, dateRange, scopeFilter } from './admin-attendance.js';
import { attendanceWithSchedule, markExpired } from './attendance-records.js';
import { attendanceStateAt, checkoutGracePeriod } from './attendance-rules.js';
import { resolveAttendanceScheduleRows } from './attendance-schedule.js';
import { createWorkbook, xlsxType } from './employee-xlsx.js';
import { adminRoles, date, invalid, localDate, managementErrors, pageOptions } from './management.js';
import { authorize, requireSession } from './session.js';

const dayMs = 86_400_000;
const monthColumns = {
  employeeCode: 'Employee ID', fullName: 'Full Name', outletName: 'Outlet', month: 'Month',
  scheduledDays: 'Scheduled Days', fullDays: 'Full Days', halfDays: 'Half Days', absentDays: 'Absent Days',
  offDays: 'Off Days', holidayWorkedDays: 'Holiday Worked Days', pendingDays: 'Pending Days', totalCredit: 'Total Credit',
};
const dailyColumns = {
  employeeCode: 'Employee ID', fullName: 'Full Name', outletName: 'Outlet', workDate: 'Work Date',
  scheduledStart: 'Scheduled Start (UTC)', scheduledEnd: 'Scheduled End (UTC)',
  checkIn: 'Check In (UTC)', checkOut: 'Check Out (UTC)', status: 'Status', credit: 'Credit',
};

function monthlyRange(query) {
  const { month } = query;
  if (typeof month !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) invalid('month must use YYYY-MM.');
  const from = date(month + '-01', 'month');
  const last = new Date(from);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const to = query.throughDate === undefined ? last.toISOString().slice(0, 10) : date(query.throughDate, 'throughDate');
  if (!to.startsWith(month + '-')) invalid('throughDate must be within month.');
  return [from, to];
}

async function reportDays(db, scope, [from, to], at) {
  await markExpired(db, scope, at);
  const { rows: employees } = await db.query(`
    SELECT e.id AS "employeeId", e.employee_code AS "employeeCode", e.full_name AS "fullName",
      e.outlet_id AS "outletId", o.name AS "outletName", o.timezone,
      GREATEST(min(p.active_from), $4::date)::text AS "firstDate"
    FROM markora.employees e
    JOIN markora.outlets o ON (o.organization_id,o.id) = (e.organization_id,e.outlet_id)
    JOIN markora.employee_active_periods p ON (p.organization_id,p.employee_id) = (e.organization_id,e.id)
    WHERE e.organization_id = $1 AND ($2::uuid IS NULL OR e.outlet_id = $2) AND ($3::uuid IS NULL OR e.id = $3)
      AND p.active_from <= $5 AND (p.active_to IS NULL OR p.active_to > $4)
    GROUP BY e.id, o.id ORDER BY e.employee_code, e.id
  `, [...scope, from, to]);
  if (!employees.length) return [];

  const identity = new Map();
  const lastDates = new Map();
  let firstDate = to;
  let lastDate = from;
  const outletDates = new Map();
  for (const { timezone, firstDate: employeeFirst, ...employee } of employees) {
    if (!outletDates.has(timezone)) outletDates.set(timezone, localDate(timezone, at));
    const today = outletDates.get(timezone);
    const employeeLast = to < today ? to : today;
    if (employeeLast < employeeFirst) continue;
    identity.set(employee.employeeId, employee);
    lastDates.set(employee.employeeId, employeeLast);
    if (employeeFirst < firstDate) firstDate = employeeFirst;
    if (employeeLast > lastDate) lastDate = employeeLast;
  }
  if (!identity.size) return [];

  const dates = [];
  const lastMs = Date.parse(lastDate);
  for (let ms = Date.parse(firstDate); ms <= lastMs; ms += dayMs) {
    dates.push(new Date(ms).toISOString().slice(0, 10));
  }
  const schedules = await resolveAttendanceScheduleRows(db, {
    organizationId: scope[0], outletId: scope[1], employeeIds: [...identity.keys()], workDates: dates,
  });
  const { rows: records } = await db.query(`
    SELECT ${attendanceWithSchedule} FROM markora.attendance a WHERE ${scopeFilter}
      AND work_date BETWEEN $4 AND $5 AND EXISTS (
        SELECT 1 FROM markora.employee_active_periods p
        WHERE (p.organization_id,p.employee_id) = (a.organization_id,a.employee_id)
          AND daterange(p.active_from, p.active_to, '[)') @> a.work_date
      )
  `, [...scope, firstDate, lastDate]);
  const key = ({ employeeId, workDate }) => employeeId + '/' + workDate;
  const days = new Map();
  for (const { shiftId, outletId, ...schedule } of schedules) {
    if (schedule.workDate > lastDates.get(schedule.employeeId)) continue;
    days.set(key(schedule), { ...schedule, checkIn: null, checkOut: null, ...attendanceStateAt(schedule, null, at) });
  }
  for (const record of records) {
    if (!identity.has(record.employeeId) || record.workDate > lastDates.get(record.employeeId)) continue;
    days.set(key(record), { ...record, ...attendanceStateAt(record, record, at) });
  }
  return [...days.values()].map(({ employeeId, ...day }) => ({ ...identity.get(employeeId), ...day }));
}

function monthlyRows(days, month) {
  const totals = new Map();
  for (const { employeeId, employeeCode, fullName, outletId, outletName, status, workingDay } of days) {
    if (!totals.has(employeeId)) {
      totals.set(employeeId, { employeeId, employeeCode, fullName, outletId, outletName, month, scheduledDays: 0,
        fullDays: 0, halfDays: 0, absentDays: 0, offDays: 0, holidayWorkedDays: 0, pendingDays: 0, totalCredit: 0 });
    }
    const row = totals.get(employeeId);
    if (workingDay) row.scheduledDays++;
    switch (status) {
      case 'PRESENT': row.fullDays++; break;
      case 'HALF_DAY': row.halfDays++; break;
      case 'ABSENT': row.absentDays++; break;
      case 'HOLIDAY': row.offDays++; break;
      case 'HOLIDAY_WORKED': row.holidayWorkedDays++; break;
      case 'INCOMPLETE':
      case 'EARLY_OUT_PENDING':
      case 'HOLIDAY_WORK_PENDING': row.pendingDays++; break;
    }
    row.totalCredit = row.fullDays + 0.5 * row.halfDays + row.holidayWorkedDays;
  }
  return [...totals.values()].sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
}

export async function employeePerformance(db, employee, requestedMonth, at) {
  const today = localDate(employee.timezone, at);
  const month = requestedMonth ?? today.slice(0, 7);
  const range = monthlyRange({ month });
  if (range[0] > today) invalid('Select the current month or an earlier month.');
  const scope = [employee.organization_id, employee.outlet_id, employee.id];
  const days = await reportDays(db, scope, range, at);
  const summary = monthlyRows(days, month)[0];
  const { rows: [period] } = await db.query(
    'SELECT min(active_from)::text AS first FROM markora.employee_active_periods WHERE organization_id = $1 AND employee_id = $2',
    [employee.organization_id, employee.id],
  );
  return {
    month, today, firstMonth: period.first?.slice(0, 7) ?? today.slice(0, 7), fullName: employee.full_name, employeeCode: employee.employee_code, outletName: employee.outlet_name,
    summary: summary ?? null,
    percentage: summary?.scheduledDays ? Math.round(100 * summary.totalCredit / summary.scheduledDays) : null,
    days: days.map(({ workDate, status, checkIn, checkOut }) => ({ workDate, status, checkIn, checkOut })),
  };
}

function csvCell(value) {
  const text = String(value);
  const safe = typeof value === 'string' && /^(?:\s*[=+@-]|[\t\r\n])/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function reportRows(columns, records) {
  return [Object.values(columns), ...records.map((record) => Object.keys(columns).map((key) => {
    const value = record[key];
    return value instanceof Date ? value.toISOString() : value ?? '';
  }))];
}

function csv(rows) {
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function byWorkDate(a, b) {
  return a.workDate.localeCompare(b.workDate) || a.employeeCode.localeCompare(b.employeeCode);
}

export async function archiveCsv(db, job, at) {
  const { organization_id: org, periodStart, periodEnd, type } = job;
  const { rows: [{ closedAfter }] } = await db.query(`SELECT max(($2::date + 1)::timestamp AT TIME ZONE timezone)
    AS "closedAfter" FROM markora.outlets WHERE organization_id = $1`, [org, periodEnd]);
  if (closedAfter && at < closedAfter) return { readyAt: closedAfter };
  const days = await reportDays(db, [org, null, null], [periodStart, periodEnd], at);
  // Checkout is allowed through its inclusive deadline, including on holidays.
  const latest = days.reduce((end, day) => Math.max(end, +day.scheduledEnd + checkoutGracePeriod + 1), 0);
  if (latest > at) return { readyAt: new Date(latest) };
  if (type === 'MONTHLY') return { body: csv(reportRows(monthColumns, monthlyRows(days, periodStart.slice(0, 7)))) };
  return { body: csv(reportRows(dailyColumns, days.sort(byWorkDate))) };
}

async function sendDownload(res, format, filename, columns, records) {
  const rows = reportRows(columns, records);
  res.attachment(filename + '.' + format);
  if (format === 'xlsx') return res.type(xlsxType).send(await createWorkbook(rows, 'Attendance'));
  return res.type('text/csv; charset=utf-8').send(csv(rows));
}

function downloadFormat(query) {
  const format = query.format ?? 'csv';
  if (format !== 'csv' && format !== 'xlsx') invalid('format must be csv or xlsx.');
  return format;
}

export function attendanceReportsRouter({ pool, webOrigin, now }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: adminRoles }));
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/monthly', async (req, res) => {
    const range = monthlyRange(req.query);
    const { page, pageSize, offset } = pageOptions(req.query);
    const scope = await attendanceScope(pool, req);
    const rows = monthlyRows(await reportDays(pool, scope, range, now()), req.query.month);
    const items = rows.slice(offset, offset + pageSize).map(({ outletName, month, ...row }) => row);
    return res.json({ data: { items, page, pageSize, total: rows.length } });
  });

  router.get('/monthly/download', async (req, res) => {
    const range = monthlyRange(req.query);
    const format = downloadFormat(req.query);
    const scope = await attendanceScope(pool, req);
    const rows = monthlyRows(await reportDays(pool, scope, range, now()), req.query.month);
    return sendDownload(res, format, 'attendance-' + req.query.month, monthColumns, rows);
  });

  router.get('/daily/download', async (req, res) => {
    const range = dateRange(req.query);
    if (range.includes(null)) invalid('from and to are required.');
    const format = downloadFormat(req.query);
    const scope = await attendanceScope(pool, req);
    const rows = await reportDays(pool, scope, range, now());
    rows.sort(byWorkDate);
    return sendDownload(res, format, 'attendance-' + range.join('-to-'), dailyColumns, rows);
  });

  router.use(managementErrors);
  return router;
}
