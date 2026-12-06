import { createPublicKey, verify } from 'node:crypto';
import { Router } from 'express';
import { attendanceStateAt, checkInWindowOpen, checkoutGracePeriod, ordinaryCheckInDecision, ordinaryCheckoutOutcome } from './attendance-rules.js';
import { resolveAttendanceSchedules } from './attendance-schedule.js';
import { transaction } from './db.js';
import { lockEmployeeSession, requireMobile } from './employee-session.js';
import { date, fields, invalid, localDate, ManagementError, managementErrors, pageOptions, uuid } from './management.js';
import { verifyQrToken } from './qr-token.js';
import { authorize, requireSession, tokenHash } from './session.js';

const operation = 'ATTENDANCE_PUNCH';
const output = `id, employee_id AS "employeeId", work_date::text AS "workDate", check_in AS "checkIn",
  check_out AS "checkOut", status, late, credit::double precision`;
const withSchedule = `${output}, scheduled_start AS "scheduledStart", scheduled_end AS "scheduledEnd",
  cutoff_at AS "checkInDeadline", (applied_schedule_snapshot->>'workingDay')::boolean AS "workingDay"`;
const employeeFilter = 'organization_id = $1 AND outlet_id = $2 AND employee_id = $3';
const employeeIds = (employee) => [employee.organization_id, employee.outlet_id, employee.id];
const receiptFilter = 'organization_id = $1 AND actor_id = $2 AND operation = $3 AND request_id = $4';

const messages = {
  CHECKIN_TOO_EARLY: 'The check-in window has not opened.',
  CHECKIN_DEADLINE_PASSED: 'The check-in deadline has passed. Contact your admin.',
  CHECKOUT_WINDOW_EXPIRED: 'The checkout window has expired. Contact your admin.',
  PREVIOUS_CHECKOUT_UNRESOLVED: 'Ask your admin to resolve the previous missing checkout.',
  SCHEDULE_UNAVAILABLE: 'No effective schedule is available.',
  ATTENDANCE_DATE_CHANGED: 'The attendance work date has changed. Refresh and scan again.',
  DUPLICATE_PUNCH: 'This attendance action is already complete.',
  OUT_WITHOUT_IN: 'Check in before checking out.',
};

function punchRequest(body) {
  const input = fields(body, ['deviceId', 'requestId', 'action', 'workDate', 'qrToken', 'issuedAt', 'signature']);
  const { deviceId, requestId, action, workDate, qrToken, issuedAt } = input;
  if (uuid(deviceId, 'deviceId') !== deviceId) invalid('deviceId must be lowercase.');
  if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
    invalid('requestId must be a lowercase UUIDv4.');
  }
  if (action !== 'IN' && action !== 'OUT') invalid('action must be IN or OUT.');
  date(workDate, 'workDate');
  if (typeof qrToken !== 'string' || !/^[A-Za-z0-9_.-]{1,2048}$/.test(qrToken)) {
    throw new ManagementError(400, 'QR_INVALID', 'Scan a valid attendance QR.');
  }
  if (typeof issuedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(issuedAt)
      || !Number.isFinite(Date.parse(issuedAt)) || new Date(issuedAt).toISOString() !== issuedAt) {
    throw new ManagementError(400, 'PROOF_TIMESTAMP_INVALID', 'Use a current UTC timestamp with milliseconds.');
  }
  const signed = Buffer.from(['v1', deviceId, requestId, action, workDate, qrToken, issuedAt].join('\n'), 'utf8');
  return { ...input, signed };
}

async function verifyDevice(db, ids, punch) {
  const { rows: [device] } = await db.query(`
    SELECT public_key FROM markora.employee_devices
    WHERE organization_id = $1 AND employee_id = $2 AND id = $3 AND status = 'APPROVED'
  `, [ids[0], ids[2], punch.deviceId]);
  if (!device) throw new ManagementError(403, 'DEVICE_NOT_APPROVED', 'Use your approved device.');

  const { signature } = punch;
  if (typeof signature === 'string' && /^[A-Za-z0-9+/]{1,96}={0,2}$/.test(signature)) {
    const bytes = Buffer.from(signature, 'base64');
    const key = createPublicKey({ key: device.public_key, type: 'spki', format: 'der' });
    if (bytes.length <= 72 && bytes.toString('base64') === signature
        && verify('sha256', punch.signed, { key, dsaEncoding: 'der' }, bytes)) return;
  }
  throw new ManagementError(403, 'INVALID_SIGNATURE', 'The device signature is invalid.');
}

async function checkKiosk(db, secret, employee, punch, receivedAt) {
  if (Math.abs(receivedAt.getTime() - Date.parse(punch.issuedAt)) > 60_000) {
    throw new ManagementError(400, 'PROOF_TIMESTAMP_INVALID', 'Create a fresh device signature.');
  }
  const claims = verifyQrToken(secret, punch.qrToken, receivedAt, employee);
  const kiosk = await db.query(`
    SELECT 1 FROM markora.kiosks WHERE organization_id = $1 AND outlet_id = $2 AND id = $3
      AND revoked_at IS NULL AND session_expires_at > $4
    FOR SHARE
  `, [claims.organizationId, claims.outletId, claims.kioskId, receivedAt]);
  if (!kiosk.rowCount) throw new ManagementError(400, 'QR_INVALID', 'Scan a valid attendance QR.');
}

async function markExpired(db, ids, at) {
  await db.query(`
    WITH expired AS (
      UPDATE markora.attendance SET status = 'INCOMPLETE', credit = NULL
      WHERE ${employeeFilter} AND status = 'CHECKED_IN' AND check_in IS NOT NULL AND check_out IS NULL
        AND scheduled_end < $4::timestamptz - $5::double precision * interval '1 millisecond'
      RETURNING organization_id, outlet_id, employee_id, id
    )
    INSERT INTO markora.reviews (organization_id, outlet_id, employee_id, attendance_id, type)
    SELECT organization_id, outlet_id, employee_id, id, 'MISSING_OUT' FROM expired
    ON CONFLICT DO NOTHING
  `, [...ids, at, checkoutGracePeriod]);
}

function adjacentDates(workDate) {
  const midnight = Date.parse(workDate);
  const day = 86_400_000;
  return [-day, 0, day].map((offset) => new Date(midnight + offset).toISOString().slice(0, 10));
}

async function attendanceContext(db, employee, at, requestedDate) {
  const ids = employeeIds(employee);
  const today = localDate(employee.timezone, at);
  const schedules = await resolveAttendanceSchedules(db, {
    organizationId: ids[0], outletId: ids[1], employeeId: ids[2], workDates: adjacentDates(today),
  });
  const inSchedule = schedules.find((schedule) => checkInWindowOpen(schedule, at))
    ?? schedules.find((schedule) => schedule.workDate === today);
  const { rows: records } = await db.query(`
    SELECT ${withSchedule} FROM markora.attendance WHERE ${employeeFilter}
      AND (status IN ('CHECKED_IN', 'INCOMPLETE') OR work_date = ANY($4::date[]))
    ORDER BY work_date
  `, [...ids, [...new Set([today, inSchedule?.workDate, requestedDate].filter(Boolean))]]);
  const outRecord = records.find((record) => record.status === 'CHECKED_IN' && record.checkIn && !record.checkOut);
  const inRecord = records.find(({ workDate }) => workDate === (inSchedule?.workDate ?? today));
  const inDecision = inSchedule ? ordinaryCheckInDecision(inSchedule, records, at) : {
    blockedReason: records.some((record) => record.workDate < today && record.status === 'INCOMPLETE')
      ? 'PREVIOUS_CHECKOUT_UNRESOLVED' : 'SCHEDULE_UNAVAILABLE',
  };
  return { today, inSchedule, inRecord, inDecision, outRecord, records };
}

function todayData({ today, inSchedule, inRecord, inDecision, outRecord }, at) {
  const actionWorkDates = {};
  if (outRecord) actionWorkDates.OUT = outRecord.workDate;
  if (!inRecord && !inDecision.blockedReason) actionWorkDates.IN = inSchedule.workDate;
  const record = outRecord ?? inRecord;
  const schedule = record ?? inSchedule;
  const status = schedule ? attendanceStateAt(schedule, record, at).status : 'NOT_STARTED';
  return {
    workDate: schedule?.workDate ?? today, status, checkIn: record?.checkIn ?? null, checkOut: record?.checkOut ?? null,
    scheduledStart: schedule?.scheduledStart ?? null, scheduledEnd: schedule?.scheduledEnd ?? null,
    checkInDeadline: schedule?.checkInDeadline ?? null, allowedActions: Object.keys(actionWorkDates), actionWorkDates,
    blockedReason: inDecision.blockedReason, late: record?.late ?? false,
  };
}

function rejection(code) {
  return { statusCode: 409, body: { error: { code, message: messages[code], fields: {} } } };
}

function success(data) {
  return { statusCode: 200, body: { data } };
}

async function applyIn(db, employee, at, workDate, context) {
  const { inSchedule, inDecision, records } = context;
  if (inDecision.blockedReason === 'PREVIOUS_CHECKOUT_UNRESOLVED') return rejection(inDecision.blockedReason);
  if (records.some((record) => record.workDate === workDate)) return rejection('DUPLICATE_PUNCH');
  if (!inSchedule) return rejection('SCHEDULE_UNAVAILABLE');
  if (inSchedule.workDate !== workDate) return rejection('ATTENDANCE_DATE_CHANGED');
  if (inDecision.blockedReason) return rejection(inDecision.blockedReason);
  const { rows: [data] } = await db.query(`
    INSERT INTO markora.attendance (organization_id, outlet_id, employee_id, work_date,
      check_in, status, late, scheduled_start, scheduled_end, cutoff_at, applied_schedule_snapshot)
    VALUES ($1, $2, $3, $4, $5, 'CHECKED_IN', $6, $7, $8, $9, $10)
    RETURNING ${output}
  `, [...employeeIds(employee), workDate, at, inDecision.late, inSchedule.scheduledStart,
    inSchedule.scheduledEnd, inSchedule.checkInDeadline, {
      workingDay: inSchedule.workingDay, timezone: employee.timezone,
    }]);
  return success(data);
}

async function applyOut(db, ids, at, workDate, { records, outRecord }) {
  const record = records.find((item) => item.workDate === workDate);
  if (record?.checkOut) return rejection('DUPLICATE_PUNCH');
  if (!record?.checkIn) return rejection(outRecord ? 'ATTENDANCE_DATE_CHANGED' : 'OUT_WITHOUT_IN');
  if (record.status === 'INCOMPLETE') return rejection('CHECKOUT_WINDOW_EXPIRED');
  if (record.status !== 'CHECKED_IN') return rejection('DUPLICATE_PUNCH');
  if (outRecord?.id !== record.id) return rejection('ATTENDANCE_DATE_CHANGED');
  const outcome = ordinaryCheckoutOutcome(record, at);
  if (!outcome) return rejection('CHECKOUT_WINDOW_EXPIRED');
  const status = record.workingDay ? outcome.status : 'HOLIDAY_WORK_PENDING';
  const credit = record.workingDay ? outcome.credit : null;
  const { rows: [data] } = await db.query(`
    UPDATE markora.attendance SET check_out = $4, status = $5, credit = $6
    WHERE ${employeeFilter} AND id = $7 RETURNING ${output}
  `, [...ids, at, status, credit, record.id]);
  const types = [];
  if (outcome.status === 'EARLY_OUT_PENDING') types.push('EARLY_OUT');
  if (!record.workingDay) types.push('HOLIDAY_WORK');
  if (types.length) {
    await db.query(`
      INSERT INTO markora.reviews (organization_id, outlet_id, employee_id, attendance_id, type)
      SELECT $1, $2, $3, $4, unnest($5::text[])
    `, [...ids, record.id, types]);
  }
  return success(data);
}

export function attendanceRouter({ pool, webOrigin, qrSecret, now }) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(requireSession(pool, webOrigin), authorize({ roles: ['EMPLOYEE'] }), requireMobile);

  router.get('/me/today', async (req, res) => {
    const data = await transaction(pool, async (db) => {
      const employee = await lockEmployeeSession(db, req.auth);
      const at = now();
      await markExpired(db, employeeIds(employee), at);
      return todayData(await attendanceContext(db, employee, at), at);
    });
    return res.json({ data });
  });

  router.get('/me/history', async (req, res) => {
    const from = req.query.from === undefined ? null : date(req.query.from, 'from');
    const to = req.query.to === undefined ? null : date(req.query.to, 'to');
    if (from && to && from > to) invalid('from must not follow to.');
    const { page, pageSize, offset } = pageOptions(req.query);
    const data = await transaction(pool, async (db) => {
      const employee = await lockEmployeeSession(db, req.auth);
      const ids = employeeIds(employee);
      await markExpired(db, ids, now());
      const filter = ` FROM markora.attendance WHERE ${employeeFilter}
        AND ($4::date IS NULL OR work_date >= $4) AND ($5::date IS NULL OR work_date <= $5)`;
      const args = [...ids, from, to];
      const { rows: [{ total }] } = await db.query('SELECT count(*)::int AS total' + filter, args);
      const { rows: items } = await db.query('SELECT ' + output + filter + ' ORDER BY work_date DESC LIMIT $6 OFFSET $7',
        [...args, pageSize, offset]);
      return { items, page, pageSize, total };
    });
    return res.json({ data });
  });

  router.post('/punch', async (req, res) => {
    const receivedAt = req.punchReceivedAt;
    const punch = punchRequest(req.body);
    const hash = tokenHash(punch.signed);
    const actor = req.auth.user;
    const receiptKey = [actor.organization_id, actor.id, operation, punch.requestId];
    const outcome = await transaction(pool, async (db) => {
      const employee = await lockEmployeeSession(db, req.auth);
      const ids = employeeIds(employee);
      await verifyDevice(db, ids, punch);
      const { rows: [receipt] } = await db.query(
        'SELECT payload_hash, outcome FROM markora.request_receipts WHERE ' + receiptFilter, receiptKey,
      );
      if (receipt) {
        if (receipt.payload_hash !== hash) throw new ManagementError(409, 'REQUEST_ID_CONFLICT', 'Use a new request ID.');
        return receipt.outcome;
      }

      await checkKiosk(db, qrSecret, employee, punch, receivedAt);
      const at = now();
      await markExpired(db, ids, at);
      const context = await attendanceContext(db, employee, at, punch.workDate);
      const result = punch.action === 'IN'
        ? await applyIn(db, employee, at, punch.workDate, context)
        : await applyOut(db, ids, at, punch.workDate, context);
      await db.query(`
        INSERT INTO markora.request_receipts (organization_id, actor_id, operation, request_id, payload_hash, outcome)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [...receiptKey, hash, result]);
      return result;
    });
    return res.status(outcome.statusCode).json(outcome.body);
  });

  router.use(managementErrors);
  return router;
}
