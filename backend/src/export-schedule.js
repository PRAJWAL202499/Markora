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
