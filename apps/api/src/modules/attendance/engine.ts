import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { PunchResult } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { audit } from '../../security/audit.js';
import { getMembership, getUser } from '../auth/identity.js';

export type StateRow = {
  employee_id: string; state: 'IN' | 'OUT'; version: string; projection_version: string;
  open_session_id: string | null; current_outlet_id: string | null; last_accepted_at: Date | null;
};
export type ChallengeRow = {
  id: string; employee_id: string; outlet_id: string; app_device_id: string | null; hw_device_id: string | null;
  hw_event_id: string | null; binding_id: string | null; intent: 'IN' | 'OUT'; expected_state_version: string;
  nonce: string; expires_at: Date; consumed_at: Date | null;
};
export async function attendanceGate(client: PoolClient): Promise<void> {
  // Coordinate with P02's exclusive configuration lock without serializing punches.
  await client.query("SELECT pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('markora:administration',0))");
}
export async function lockState(client: PoolClient, employeeId: string): Promise<StateRow> {
  const row = (await client.query<StateRow>('SELECT * FROM attendance_private.attendance_state WHERE employee_id=$1 FOR UPDATE', [employeeId])).rows[0];
  if (!row) throw new Error('Missing P02 employee attendance state');
  return row;
}
export async function serverNow(client: PoolClient): Promise<Date> {
  return (await client.query<{ now: Date }>("SELECT date_trunc('milliseconds',clock_timestamp()) AS now")).rows[0]!.now;
}
export function checkState(state: StateRow, intent: 'IN' | 'OUT', expected: number): void {
  if (Number(state.version) !== expected || state.state === intent) {
    throw new HttpError(409, 'STATE_CONFLICT', 'Attendance changed. Read the current state and choose a fresh action.', false,
      { current_state: state.state, current_state_version: Number(state.version) });
  }
}
export async function employeeMembership(client: PoolClient, employeeId: string, outletId: string) {
  const user = await getUser(client, employeeId, true);
  if (!user || user.role !== 'EMPLOYEE' || !user.active) throw new HttpError(403, 'ACCOUNT_DISABLED', 'This employee is unavailable.');
  const membership = await getMembership(client, employeeId);
  if (!membership?.enabled || !membership.outlet_active || membership.outlet_id !== outletId) {
    throw new HttpError(403, 'OUTLET_FORBIDDEN', 'This employee is not assigned to the authenticated outlet.');
  }
  return membership;
}
export async function lockChallenge(client: PoolClient, id: string): Promise<ChallengeRow | null> {
  return (await client.query<ChallengeRow>('SELECT * FROM attendance_private.attendance_challenges WHERE id=$1 FOR UPDATE', [id])).rows[0] ?? null;
}
export function checkChallengeAge(challenge: ChallengeRow, now: Date): void {
  if (challenge.consumed_at) throw new HttpError(409, 'CHALLENGE_USED', 'The challenge has already been consumed.');
  if (challenge.expires_at <= now) throw new HttpError(410, 'CHALLENGE_EXPIRED', 'Obtain a new attendance challenge.');
}
export async function consume(client: PoolClient, challenge: ChallengeRow, now: Date): Promise<void> {
  if (!challenge.consumed_at) await client.query('UPDATE attendance_private.attendance_challenges SET consumed_at=$2 WHERE id=$1', [challenge.id, now]);
}
export function bindingFailure(): HttpError { return new HttpError(403, 'CHALLENGE_FORBIDDEN', 'The challenge does not match this employee, device, outlet, action and version.'); }
export async function transition(client: PoolClient, state: StateRow, input: {
  employeeId: string; outletId: string; membershipId: string; intent: 'IN' | 'OUT'; expected: number;
  source: 'APP' | 'HW'; appDeviceId?: string; hwDeviceId?: string; hwEventId?: string; bindingId?: string;
  capturedAt: string | null; requestHash: string; requestId: string; now: Date;
}): Promise<PunchResult> {
  checkState(state, input.intent, input.expected);
  if (input.intent === 'OUT' && state.current_outlet_id !== input.outletId) throw new HttpError(409, 'STATE_CONFLICT', 'The open session belongs to another outlet.', false,
    { current_state: state.state, current_state_version: Number(state.version) });
  const version = Number(state.version) + 1, projection = Number(state.projection_version) + 1;
  if (!Number.isSafeInteger(version) || !Number.isSafeInteger(projection)) throw new HttpError(409, 'STATE_CONFLICT', 'Attendance version capacity reached. Contact support.');
  // clock_timestamp after the row lock; distinct effective times for one employee.
  if (state.last_accepted_at && input.now <= state.last_accepted_at) throw new HttpError(503, 'DEPENDENCY_UNAVAILABLE', 'The server clock has not advanced. Retry this request.', true);
  const eventId = randomUUID();
  await client.query('INSERT INTO attendance_private.attendance_events ' +
    '(id,employee_id,outlet_id,membership_id,intent,source,effective_at,received_at,captured_at,app_device_id,hw_device_id,hw_event_id,binding_id,request_hash,state_version) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$14)',
    [eventId, input.employeeId, input.outletId, input.membershipId, input.intent, input.source, input.now,
      input.capturedAt, input.appDeviceId ?? null, input.hwDeviceId ?? null, input.hwEventId ?? null, input.bindingId ?? null, input.requestHash, version]);
  let openSessionId: string | null = null;
  if (input.intent === 'IN') {
    openSessionId = randomUUID();
    await client.query('INSERT INTO attendance_private.attendance_sessions (id,employee_id,outlet_id,in_event_id,starts_at,projection_version,review_status) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [openSessionId, input.employeeId, input.outletId, eventId, input.now, projection, 'INCOMPLETE']);
  } else {
    const closed = await client.query('UPDATE attendance_private.attendance_sessions SET out_event_id=$2,ends_at=$3,projection_version=$4,review_status=$5 WHERE id=$1 AND employee_id=$6 AND ends_at IS NULL',
      [state.open_session_id, eventId, input.now, projection, 'REVIEWED', input.employeeId]);
    if (closed.rowCount !== 1) throw new Error('Invalid open attendance projection');
  }
  await client.query('UPDATE attendance_private.attendance_state SET state=$2,version=$3,projection_version=$4,open_session_id=$5,current_outlet_id=$6,last_accepted_at=$7 WHERE employee_id=$1',
    [input.employeeId, input.intent, version, projection, openSessionId, input.outletId, input.now]);
  await client.query('UPDATE attendance_private.outlets SET first_accepted_at=COALESCE(first_accepted_at,$2) WHERE id=$1', [input.outletId, input.now]);
  await audit(client, { actorType: input.source === 'APP' ? 'USER' : 'SYSTEM', actorId: input.source === 'APP' ? input.employeeId : null,
    action: 'ATTENDANCE_ACCEPTED', targetId: eventId, outletId: input.outletId, metadata: { source: input.source, intent: input.intent, state_version: version }, requestId: input.requestId });
  await outbox(client, 'ATTENDANCE_ACCEPTED', eventId, { employee_id: input.employeeId, outlet_id: input.outletId, state_version: version });
  return { disposition: 'ACCEPTED', event_id: eventId, effective_at: input.now.toISOString(), state: input.intent, state_version: version, projection_version: projection };
}
export async function outbox(client: PoolClient, topic: string, id: string, payload: Record<string, unknown>): Promise<void> {
  await client.query('INSERT INTO attendance_private.attendance_outbox (id,topic,aggregate_id,payload) VALUES ($1,$2,$3,$4)', [randomUUID(), topic, id, JSON.stringify(payload)]);
}
