export async function resolveAttendanceScheduleRows(db, { organizationId, outletId, employeeIds, workDates }) {
  const { rows } = await db.query(`
    WITH effective_schedule AS (
      SELECT days.work_date, e.id AS employee_id, e.outlet_id, a.shift_id, o.timezone, s.late_allowance_minutes,
        COALESCE(a.start_time_override, v.start_time, os.opening_time) AS start_time,
        COALESCE(a.end_time_override, v.end_time, os.closing_time) AS end_time,
        (EXTRACT(ISODOW FROM days.work_date) = ANY(os.working_days) AND h.id IS NULL) AS working_day
      FROM unnest($4::date[]) AS days(work_date)
      CROSS JOIN markora.employees e
      JOIN markora.outlets o ON o.organization_id = e.organization_id AND o.id = e.outlet_id
      JOIN markora.organization_settings s ON s.organization_id = e.organization_id
      JOIN markora.outlet_schedules os ON os.organization_id = e.organization_id AND os.outlet_id = e.outlet_id
        AND daterange(os.effective_from, os.effective_to, '[)') @> days.work_date
      LEFT JOIN markora.shift_assignments a ON a.organization_id = e.organization_id
        AND a.outlet_id = e.outlet_id AND a.employee_id = e.id
        AND daterange(a.effective_from, a.effective_to, '[)') @> days.work_date
      LEFT JOIN markora.shift_versions v ON v.organization_id = a.organization_id AND v.shift_id = a.shift_id
        AND daterange(v.effective_from, v.effective_to, '[)') @> days.work_date
      LEFT JOIN markora.outlet_holidays h ON h.organization_id = e.organization_id
        AND h.outlet_id = e.outlet_id AND h.work_date = days.work_date
      WHERE e.organization_id = $1 AND ($2::uuid IS NULL OR e.outlet_id = $2)
        AND ($3::uuid[] IS NULL OR e.id = ANY($3))
        AND EXISTS (
          SELECT 1 FROM markora.employee_active_periods p
          WHERE p.organization_id = e.organization_id AND p.employee_id = e.id
            AND daterange(p.active_from, p.active_to, '[)') @> days.work_date
        )
    ), scheduled_instants AS (
      SELECT work_date, employee_id, outlet_id, shift_id, working_day, late_allowance_minutes,
        (work_date + start_time) AT TIME ZONE timezone AS scheduled_start,
        (work_date + (end_time < start_time)::int + end_time) AT TIME ZONE timezone AS scheduled_end
      FROM effective_schedule
      WHERE start_time <> end_time
    )
    SELECT employee_id AS "employeeId", outlet_id AS "outletId", shift_id AS "shiftId",
      work_date::text AS "workDate", working_day AS "workingDay",
      scheduled_start AS "scheduledStart", scheduled_end AS "scheduledEnd",
      LEAST(scheduled_end, scheduled_start + make_interval(mins => late_allowance_minutes)) AS "checkInDeadline"
    FROM scheduled_instants
    WHERE scheduled_end > scheduled_start
    ORDER BY work_date DESC
  `, [organizationId, outletId, employeeIds, workDates]);
  return rows;
}

export async function resolveAttendanceSchedules(db, { employeeId, ...scope }) {
  const rows = await resolveAttendanceScheduleRows(db, { ...scope, employeeIds: [employeeId] });
  return rows.map(({ employeeId, outletId, shiftId, ...schedule }) => schedule);
}

export async function resolveAttendanceSchedule(db, { workDate, ...scope }) {
  const [schedule] = await resolveAttendanceSchedules(db, { ...scope, workDates: [workDate] });
  return schedule ?? null;
}
