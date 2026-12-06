import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
  await checkRequestUnused(db, actor, operation, requestId, payload);
  conflict('This request is already in use.');
}

export async function checkRequestUnused(db, actor, operation, requestId, payload) {
  const key = [actor.organization_id, actor.id, operation, requestId];
  const { rows: [receipt] } = await db.query(
    'SELECT payload_hash FROM markora.request_receipts WHERE organization_id = $1 AND actor_id = $2'
    + ' AND operation = $3 AND request_id = $4', key,
  );
  if (!receipt) return;
  if (receipt.payload_hash !== payloadDigest(payload)) {
    conflict('This requestId was used with different input.', 'REQUEST_ID_CONFLICT');
  }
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

function allocateUsername(base, taken, nextSuffix) {
  for (let index = nextSuffix.get(base) ?? 1; ; index += 1) {
    const suffix = index === 1 ? '' : String(index);
    const username = base.slice(0, 64 - suffix.length) + suffix;
    if (taken.has(username)) continue;
    taken.add(username);
    nextSuffix.set(base, index + 1);
    return username;
  }
}

export async function createEmployees(db, { outlet, shift, today }, entries) {
  const org = outlet.organization_id;
  const { rows: [counter] } = await db.query(
    'UPDATE markora.organizations SET employee_code_counter = employee_code_counter + $2'
    + ' WHERE id = $1 RETURNING employee_code_counter', [org, entries.length],
  );
  if (!counter) missing('Organization');
  // Updating the counter locks the organization until commit. Manual and bulk creation share this lock.
  const { rows: users } = await db.query('SELECT username FROM markora.users WHERE organization_id = $1', [org]);
  const taken = new Set(users.map(({ username }) => username));
  const nextSuffix = new Map();
  const first = counter.employee_code_counter - entries.length + 1;
  const employees = entries.map(({ fullName }, index) => {
    const employeeCode = 'EMP' + String(first + index).padStart(3, '0');
    return {
      id: randomUUID(), employeeCode, fullName, outletId: outlet.id, shiftId: shift.id,
      username: allocateUsername(usernameBase(fullName, employeeCode), taken, nextSuffix),
      active: true, deviceStatus: 'PENDING', startTimeOverride: null, endTimeOverride: null,
    };
  });
  const userIds = employees.map(() => randomUUID());
  const employeeIds = employees.map(({ id }) => id);
  await db.query(
    'INSERT INTO markora.users (organization_id, outlet_id, id, username, password_hash, role, must_change_password)'
    + ' SELECT $1, $2, id, username, password_hash, \'EMPLOYEE\', true'
    + ' FROM unnest($3::uuid[], $4::text[], $5::text[]) AS accounts(id, username, password_hash)',
    [org, outlet.id, userIds, employees.map(({ username }) => username), entries.map(({ passwordHash }) => passwordHash)],
  );
  await db.query(
    'INSERT INTO markora.employees (organization_id, outlet_id, id, user_id, employee_code, full_name)'
    + ' SELECT $1, $2, id, user_id, employee_code, full_name'
    + ' FROM unnest($3::uuid[], $4::uuid[], $5::text[], $6::text[]) AS employees(id, user_id, employee_code, full_name)',
    [org, outlet.id, employeeIds, userIds, employees.map(({ employeeCode }) => employeeCode),
      employees.map(({ fullName }) => fullName)],
  );
  await db.query(
    'INSERT INTO markora.employee_active_periods (organization_id, employee_id, active_from)'
    + ' SELECT $1, id, $3 FROM unnest($2::uuid[]) AS employees(id)', [org, employeeIds, today],
  );
  await db.query(
    'INSERT INTO markora.shift_assignments (organization_id, outlet_id, employee_id, shift_id, effective_from)'
    + ' SELECT $1, $2, id, $4, $5 FROM unnest($3::uuid[]) AS employees(id)',
    [org, outlet.id, employeeIds, shift.id, today],
  );
  return employees.map((employee, index) => ({ employee, temporaryPassword: entries[index].temporaryPassword }));
}
