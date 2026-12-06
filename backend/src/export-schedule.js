import { localDate } from './management.js';

export const exportTimezone = 'Asia/Kolkata';
const dayMs = 86_400_000;
const dateText = (value) => value.toISOString().slice(0, 10);
export const exportDate = (at) => localDate(exportTimezone, at);
export const addDays = (date, days) => dateText(new Date(Date.parse(date) + days * dayMs));
const atLocalTime = (date, time) => new Date(date + 'T' + time + ':00+05:30');

export function nextWeeklyAt(after, day, time) {
  if (day == null || time == null) return null;
  const date = exportDate(after);
  const today = new Date(date).getUTCDay() || 7;
  const days = (day - today + 7) % 7;
  const candidate = atLocalTime(addDays(date, days), time);
  return candidate > after ? candidate : atLocalTime(addDays(date, days + 7), time);
}

export function nextMonthlyAt(after) {
  const current = exportDate(after);
  const candidate = atLocalTime(current.slice(0, 7) + '-03', '00:00');
  if (candidate > after) return candidate;
  const next = new Date(current.slice(0, 7) + '-03');
  next.setUTCMonth(next.getUTCMonth() + 1);
  return atLocalTime(dateText(next), '00:00');
}

async function insertJobs(db, org, code, type, periods) {
  if (!periods.length) return;
  const folder = /^[a-z0-9-]{1,64}$/.test(code) ? code : 'id_' + org;
  const jobs = periods.map(({ start, end, due }) => {
    const name = type === 'WEEKLY' ? start + '_to_' + end : start.slice(0, 7);
    const category = type === 'WEEKLY' ? 'Weekly_Attendance' : 'Monthly_Reports';
    return { start, end, due, path: '/Markora/' + folder + '/' + category + '/' + start.slice(0, 4) + '/' + name + '.csv' };
  });
  await db.query(`INSERT INTO markora.export_jobs (organization_id, type, period_start, period_end, due_at, path)
    SELECT $1, $2, start, "end", due, path
    FROM jsonb_to_recordset($3::jsonb) AS jobs(start date, "end" date, due timestamptz, path text)
    ON CONFLICT (organization_id, type, period_end) DO NOTHING`, [org, type, JSON.stringify(jobs)]);
}

export async function queueWeekly(db, org, code, schedule, at) {
  let { next_weekly_at: due, day, time } = schedule;
  if (!due || due > at || day == null || time == null) return due;
  const { rows: [{ lastEnd }] } = await db.query(`SELECT max(period_end)::text AS "lastEnd" FROM markora.export_jobs
    WHERE organization_id = $1 AND type = 'WEEKLY'`, [org]);
  const periods = [];
  let last = lastEnd;
  while (due <= at) {
    const end = addDays(exportDate(due), -1);
    if (!last || end > last) {
      periods.push({ start: last ? addDays(last, 1) : addDays(end, -6), end, due });
      last = end;
    }
    due = nextWeeklyAt(due, day, time);
  }
  await insertJobs(db, org, code, 'WEEKLY', periods);
  return due;
}

async function queueMonthly(db, org, code, due, at) {
  if (!due) return null;
  const periods = [];
  while (due <= at) {
    const end = addDays(exportDate(due).slice(0, 7) + '-01', -1);
    periods.push({ start: end.slice(0, 7) + '-01', end, due });
    due = nextMonthlyAt(due);
  }
  await insertJobs(db, org, code, 'MONTHLY', periods);
  return due;
}

export async function queueDueExports(db, at) {
  // Match settings and OAuth lock order so a schedule change cannot skip an already due period.
  const { rows } = await db.query(`SELECT s.organization_id, o.code, s.weekly_export_day AS day,
    to_char(s.weekly_export_time, 'HH24:MI') AS time, c.next_weekly_at, c.next_monthly_at
    FROM markora.organization_settings s JOIN markora.dropbox_connections c USING (organization_id)
    JOIN markora.organizations o ON o.id = s.organization_id
    WHERE c.encrypted_refresh_token IS NOT NULL AND least(c.next_weekly_at, c.next_monthly_at) <= $1
    ORDER BY least(c.next_weekly_at, c.next_monthly_at), s.organization_id
    LIMIT 10 FOR UPDATE OF s SKIP LOCKED`, [at]);
  for (const schedule of rows) {
    const { organization_id: org, code, next_monthly_at: monthly } = schedule;
    const nextWeek = await queueWeekly(db, org, code, schedule, at);
    const nextMonth = await queueMonthly(db, org, code, monthly, at);
    await db.query(`UPDATE markora.dropbox_connections SET next_weekly_at = $2, next_monthly_at = $3
      WHERE organization_id = $1`, [org, nextWeek, nextMonth]);
  }
}
