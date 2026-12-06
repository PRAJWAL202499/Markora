import { checkoutGracePeriod } from './attendance-rules.js';

export const attendanceColumns = `id, employee_id AS "employeeId", work_date::text AS "workDate",
  check_in AS "checkIn", check_out AS "checkOut", status, late, credit::double precision`;
export const attendanceWithSchedule = `${attendanceColumns}, scheduled_start AS "scheduledStart",
  scheduled_end AS "scheduledEnd", cutoff_at AS "checkInDeadline",
  (applied_schedule_snapshot->>'workingDay')::boolean AS "workingDay"`;

// Optional outlet and employee filters are NULL only for scoped admin reads.
export async function markExpired(db, [organizationId, outletId, employeeId], at) {
  await db.query(`
    WITH due AS (
      SELECT id FROM markora.attendance
      WHERE organization_id = $1 AND ($2::uuid IS NULL OR outlet_id = $2)
        AND ($3::uuid IS NULL OR employee_id = $3)
        AND status = 'CHECKED_IN' AND check_in IS NOT NULL AND check_out IS NULL
        AND scheduled_end < $4::timestamptz - $5::double precision * interval '1 millisecond'
      ORDER BY employee_id, work_date FOR UPDATE
    ), expired AS (
      UPDATE markora.attendance a SET status = 'INCOMPLETE', credit = NULL FROM due
      WHERE a.id = due.id RETURNING a.organization_id, a.outlet_id, a.employee_id, a.id
    )
    INSERT INTO markora.reviews (organization_id, outlet_id, employee_id, attendance_id, type)
    SELECT organization_id, outlet_id, employee_id, id, 'MISSING_OUT' FROM expired
    ON CONFLICT DO NOTHING
  `, [organizationId, outletId, employeeId, at, checkoutGracePeriod]);
}
