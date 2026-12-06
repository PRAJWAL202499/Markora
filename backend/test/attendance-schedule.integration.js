import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { attendanceStateAt, ordinaryCheckInDecision } from '../src/attendance-rules.js';
import { resolveAttendanceSchedule } from '../src/attendance-schedule.js';
import { migrate } from '../src/migrate.js';
import { testPool } from './test-database.js';

test('attendance resolves effective local schedules and checks employee, outlet and tenant eligibility', async (t) => {
  const pool = testPool();
  t.after(() => pool.end());
  await migrate(pool);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const organizationId = randomUUID();
    const outletId = randomUUID();
    const employeeId = randomUUID();
    const shiftId = randomUUID();
    const userId = randomUUID();
    await db.query("INSERT INTO markora.organizations (id, code, name) VALUES ($1, $1::uuid::text, 'Schedule test')", [organizationId]);
    await db.query('INSERT INTO markora.organization_settings (organization_id, late_allowance_minutes) VALUES ($1, 120)', [organizationId]);
    await db.query("INSERT INTO markora.outlets (id, organization_id, name) VALUES ($1, $2, 'Night outlet')", [outletId, organizationId]);
    await db.query(`INSERT INTO markora.outlet_schedules
      (organization_id, outlet_id, effective_from, opening_time, closing_time, working_days)
      VALUES ($1, $2, '2026-12-01', '08:00', '18:00', ARRAY[1,2,3,4,5,6])`, [organizationId, outletId]);
    await db.query(`INSERT INTO markora.users (id, organization_id, outlet_id, username, role, password_hash)
      VALUES ($1, $2, $3, 'employee', 'EMPLOYEE', 'unused')`, [userId, organizationId, outletId]);
    await db.query(`INSERT INTO markora.employees (id, user_id, organization_id, outlet_id, employee_code, full_name)
      VALUES ($1, $2, $3, $4, 'EMP001', 'Fixture')`, [employeeId, userId, organizationId, outletId]);
    await db.query(`INSERT INTO markora.employee_active_periods (organization_id, employee_id, active_from, active_to)
      VALUES ($1, $2, '2026-12-05', '2026-12-15')`, [organizationId, employeeId]);
    await db.query("INSERT INTO markora.shifts (id, organization_id, outlet_id, name) VALUES ($1, $2, $3, 'Dated shift')",
      [shiftId, organizationId, outletId]);
    await db.query(`INSERT INTO markora.shift_versions (organization_id, shift_id, effective_from, effective_to, start_time, end_time)
      VALUES ($1, $2, '2026-12-06', '2026-12-10', '09:00', '17:00'), ($1, $2, '2026-12-10', NULL, '22:00', '06:00')`,
    [organizationId, shiftId]);
    await db.query(`INSERT INTO markora.shift_assignments
      (organization_id, outlet_id, employee_id, shift_id, effective_from, effective_to, start_time_override)
      VALUES ($1, $2, $3, $4, '2026-12-06', '2026-12-09', NULL), ($1, $2, $3, $4, '2026-12-09', NULL, '23:30')`,
    [organizationId, outletId, employeeId, shiftId]);
    await db.query(`INSERT INTO markora.outlet_holidays (organization_id, outlet_id, work_date, name)
      VALUES ($1, $2, '2026-12-12', 'Holiday')`, [organizationId, outletId]);

    const scope = { organizationId, outletId, employeeId };
    const resolve = (workDate) => resolveAttendanceSchedule(db, { ...scope, workDate });
    assert.equal((await resolve('2026-12-05')).scheduledStart.toISOString(), '2026-12-05T02:30:00.000Z');
    assert.equal((await resolve('2026-12-06')).workingDay, false);
    assert.equal((await resolve('2026-12-07')).scheduledStart.toISOString(), '2026-12-07T03:30:00.000Z');
    assert.equal((await resolve('2026-12-09')).scheduledEnd.toISOString(), '2026-12-10T11:30:00.000Z');
    assert.deepEqual(await resolve('2026-12-10'), {
      workDate: '2026-12-10', workingDay: true,
      scheduledStart: new Date('2026-12-10T18:00Z'), scheduledEnd: new Date('2026-12-11T00:30Z'),
      checkInDeadline: new Date('2026-12-10T20:00Z'),
    });
    assert.equal((await resolve('2026-12-12')).workingDay, false);
    assert.equal(await resolve('2026-12-04'), null);
    assert.equal(await resolve('2026-12-15'), null);
    for (const field of ['organizationId', 'outletId', 'employeeId']) {
      assert.equal(await resolveAttendanceSchedule(db, { ...scope, [field]: randomUUID(), workDate: '2026-12-10' }), null);
    }

    await db.query('UPDATE markora.organization_settings SET late_allowance_minutes = 600 WHERE organization_id = $1',
      [organizationId]);
    for (const workDate of ['2026-12-07', '2026-12-10']) {
      const capped = await resolve(workDate);
      assert.deepEqual(capped.checkInDeadline, capped.scheduledEnd);
      assert.deepEqual(ordinaryCheckInDecision(capped, [], capped.scheduledEnd), { late: true, blockedReason: null });
      const afterEnd = new Date(+capped.scheduledEnd + 1);
      assert.deepEqual(ordinaryCheckInDecision(capped, [], afterEnd), { blockedReason: 'CHECKIN_DEADLINE_PASSED' });
      assert.deepEqual(attendanceStateAt(capped, null, afterEnd), { status: 'ABSENT', credit: 0 });
    }
  } finally {
    try {
      await db.query('ROLLBACK');
    } finally {
      db.release();
    }
  }
});
