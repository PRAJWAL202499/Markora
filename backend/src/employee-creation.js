import { createHash, randomBytes } from 'node:crypto';
import { getOutlet, invalid, label, localDate, missing, conflict } from './management.js';
import { hashPassword } from './passwords.js';
import { getShift, shiftTimesAt } from './shifts.js';

export function employeeName(value) {
  const name = label(value, 'fullName');
  if (!/\p{L}/u.test(name) || /[\ufffe\uffff]/u.test(name)) invalid('fullName must contain valid name text.');
  return name;
}

export function requestIdentifier(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) {
    invalid('requestId must be a nonempty request identifier up to 128 characters.');
  }
  return value;
}

export function payloadDigest(payload) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export async function reserveRequest(db, actor, operation, requestId, payload) {
  const key = [actor.organization_id, actor.id, operation, requestId];
  const digest = payloadDigest(payload);
  const result = await db.query(
    'INSERT INTO markora.request_receipts (organization_id, actor_id, operation, request_id, payload_hash)'
    + ' VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING', [...key, digest],
  );
  if (result.rowCount) return;
  const { rows: [receipt] } = await db.query(
    'SELECT payload_hash FROM markora.request_receipts WHERE organization_id = $1 AND actor_id = $2'
    + ' AND operation = $3 AND request_id = $4', key,
  );
  if (receipt.payload_hash !== digest) conflict('This requestId was used with different input.', 'REQUEST_ID_CONFLICT');
  conflict('This request was already completed. Reset the employee password if the credentials were lost.');
}

export function recordOutcome(db, actor, operation, requestId, outcome) {
  return db.query(
    'UPDATE markora.request_receipts SET outcome = $5 WHERE organization_id = $1 AND actor_id = $2'
    + ' AND operation = $3 AND request_id = $4',
    [actor.organization_id, actor.id, operation, requestId, outcome],
  );
}

export async function creationTarget(db, scope, outletId, shiftId) {
  const outlet = await getOutlet(db, scope, outletId);
  const shift = await getShift(db, [outlet.organization_id, outletId], shiftId);
  const today = localDate(outlet.timezone);
  const times = await shiftTimesAt(db, outlet.organization_id, shiftId, today);
  if (times.startTime === null) conflict('The selected shift does not have a current schedule.');
  return { outlet, shift, today };
}

export async function passwordForEmployee() {
  const temporaryPassword = randomBytes(18).toString('base64url');
  return { temporaryPassword, passwordHash: await hashPassword(temporaryPassword) };
}

function usernameBase(fullName, employeeCode) {
  const normalized = fullName.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
  return normalized.slice(0, 64) || employeeCode.toLowerCase();
}

async function insertAccount(db, org, outletId, fullName, employeeCode, passwordHash, nextSuffix) {
  const base = usernameBase(fullName, employeeCode);
  for (let index = nextSuffix.get(base) ?? 1; ; index += 1) {
    const suffix = index === 1 ? '' : String(index);
    const username = base.slice(0, 64 - suffix.length) + suffix;
    const { rows: [user] } = await db.query(
      'INSERT INTO markora.users (organization_id, outlet_id, username, password_hash, role, must_change_password)'
      + ' VALUES ($1, $2, $3, $4, \'EMPLOYEE\', true)'
      + ' ON CONFLICT (organization_id, username) DO NOTHING RETURNING id, username',
      [org, outletId, username, passwordHash],
    );
    if (user) {
      nextSuffix.set(base, index + 1);
      return user;
    }
  }
}

export async function createEmployees(db, { outlet, shift, today }, entries) {
  const org = outlet.organization_id;
  const { rows: [counter] } = await db.query(
    'UPDATE markora.organizations SET employee_code_counter = employee_code_counter + $2'
    + ' WHERE id = $1 RETURNING employee_code_counter', [org, entries.length],
  );
  if (!counter) missing('Organization');
  const last = counter.employee_code_counter;
  const created = [];
  const nextSuffix = new Map();
  for (const [index, { fullName, temporaryPassword, passwordHash }] of entries.entries()) {
    const employeeCode = 'EMP' + String(last - entries.length + index + 1).padStart(3, '0');
    const user = await insertAccount(db, org, outlet.id, fullName, employeeCode, passwordHash, nextSuffix);
    const { rows: [{ id }] } = await db.query(
      'INSERT INTO markora.employees (organization_id, outlet_id, user_id, employee_code, full_name)'
      + ' VALUES ($1, $2, $3, $4, $5) RETURNING id', [org, outlet.id, user.id, employeeCode, fullName],
    );
    await db.query('INSERT INTO markora.employee_active_periods (organization_id, employee_id, active_from)'
      + ' VALUES ($1, $2, $3)', [org, id, today]);
    await db.query('INSERT INTO markora.shift_assignments'
      + ' (organization_id, outlet_id, employee_id, shift_id, effective_from) VALUES ($1, $2, $3, $4, $5)',
    [org, outlet.id, id, shift.id, today]);
    created.push({
      employee: {
        id, employeeCode, fullName, username: user.username, outletId: outlet.id, shiftId: shift.id,
        active: true, deviceStatus: 'PENDING', startTimeOverride: null, endTimeOverride: null,
      },
      temporaryPassword,
    });
  }
  return created;
}
