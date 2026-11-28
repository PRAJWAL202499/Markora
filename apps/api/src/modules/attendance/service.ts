import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  appChallengeSchema, attendanceSessionSchema, attendanceEventSchema, employeeStateSchema,
  attendanceLogSchema, punchResultSchema, errorResponseSchema,
  type AttendancePunch, type AttendanceQuery
} from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { Pagination } from '../../http/pagination.js';
import { randomToken } from '../../security/crypto.js';
import { AuthService } from '../auth/service.js';
import { loadPrincipal, requireEmployee, requireApprovedEmployee, type Principal } from '../auth/identity.js';
import { attendanceGate, bindingFailure, checkChallengeAge, checkState, consume, employeeMembership, lockChallenge, lockState, serverNow, transition } from './engine.js';
import { bodyHash, verifyAppSignature } from './signing.js';
import { validateQr } from './qr.js';

export type StoredResponse = { status: number; body: unknown };
export class AttendanceService {
  readonly pagination: Pagination;
  constructor(readonly auth: AuthService) { this.pagination = new Pagination(auth.security); }
  write<T>(principal: Principal, operation: (client: PoolClient, current: Principal) => Promise<T>): Promise<T> {
    return this.auth.database.transaction(async client => {
      await attendanceGate(client);
      const current = await loadPrincipal(client, principal.session.id, true);
      requireApprovedEmployee(current);
      return operation(client, current);
    });
  }
  state(principal: Principal) {
    return this.auth.database.transaction(async client => {
      const current = await loadPrincipal(client, principal.session.id);
      requireEmployee(current);
      // A state-row share lock gives a coherent state/event/session snapshot.
      const state = (await client.query('SELECT * FROM attendance_private.attendance_state WHERE employee_id=$1 FOR SHARE', [current.user.id])).rows[0];
      const outlet = await outletView(client, current.membership!.outlet_id);
      const session = state.open_session_id ? (await client.query('SELECT * FROM attendance_private.attendance_sessions WHERE id=$1', [state.open_session_id])).rows[0] : null;
      const event = (await client.query('SELECT e.* FROM attendance_private.attendance_events e WHERE employee_id=$1 AND NOT EXISTS (SELECT 1 FROM attendance_private.event_decisions d WHERE d.event_id=e.id) ORDER BY effective_at DESC,id DESC LIMIT 1', [current.user.id])).rows[0];
      const reviews = (await client.query<{ count: string }>("SELECT count(*) FROM attendance_private.review_items WHERE employee_id=$1 AND status='OPEN'", [current.user.id])).rows[0]!.count;
      return employeeStateSchema.parse({ employee_id: current.user.id, state: state.state, state_version: Number(state.version),
        projection_version: Number(state.projection_version), open_session: session ? sessionView(session) : null,
        last_event: event ? eventView(event) : null, review_count: Number(reviews), outlet, server_time: (await serverNow(client)).toISOString() });
    });
  }
  history(principal: Principal, query: AttendanceQuery) {
    return this.auth.database.transaction(async client => {
      const current = await loadPrincipal(client, principal.session.id);
      requireEmployee(current);
      const state = (await client.query('SELECT version,projection_version,(SELECT COALESCE(max(projection_version),0) FROM attendance_private.correction_history WHERE employee_id=$1) AS correction_epoch FROM attendance_private.attendance_state WHERE employee_id=$1 FOR SHARE', [current.user.id])).rows[0]!;
      const outlet = await outletView(client, current.membership!.outlet_id);
      const context = ['attendance', current.user.id, current.membership!.id, query.month, query.limit, state.correction_epoch].join(':');
      const cursor = this.pagination.read(query.cursor, context);
      const snapshot = cursor?.snapshot ?? Number(state.version);
      const range = (await client.query<{ start: Date; end: Date }>(
        "SELECT $1::date::timestamp AT TIME ZONE $2 AS start, ($1::date+INTERVAL '1 month')::timestamp AT TIME ZONE $2 AS end", [query.month + '-01', outlet.timezone])).rows[0]!;
      const rows = (await client.query(
        "SELECT e.*,CASE WHEN d.id IS NULL THEN 'ACCEPTED' ELSE 'VOIDED' END AS disposition FROM attendance_private.attendance_events e LEFT JOIN attendance_private.event_decisions d ON d.event_id=e.id WHERE employee_id=$1 AND effective_at >= $2 AND effective_at < $3 " +
        "AND ($4::timestamptz IS NULL OR (e.effective_at,e.id)>($4::timestamptz,$5::uuid)) AND (state_version<=$7 OR source='ADMIN' OR EXISTS (SELECT 1 FROM attendance_private.hw_event_decisions h WHERE h.attendance_event_id=e.id)) ORDER BY effective_at,id LIMIT $6",
        [current.user.id, range.start, range.end, cursor?.time ?? null, cursor?.id ?? null, query.limit + 1, snapshot])).rows;
      const items = rows.slice(0, query.limit).map(eventView);
      const next = rows.length > query.limit ? rows[query.limit] : null;
      // Relevant session intervals for this event page, including an open session
      // spanning a month with no events. Page overlap can repeat a session ID.
      const sessions = (await client.query(
        'SELECT * FROM attendance_private.attendance_sessions WHERE employee_id=$1 AND starts_at<$3 AND (ends_at IS NULL OR ends_at>$2) ORDER BY starts_at,id LIMIT $4',
        [current.user.id, cursor?.time ?? range.start, next?.effective_at ?? range.end, query.limit + 1])).rows.map(sessionView);
      const last = items[items.length - 1];
      return attendanceLogSchema.parse({ month: query.month, timezone: outlet.timezone, projection_version: Number(state.projection_version),
        items, sessions, next_cursor: next && last ? this.pagination.next(last.id, context, last.effective_at!, snapshot) : null });
    });
  }
  challenge(principal: Principal, deviceId: string, input: z.infer<typeof appChallengeSchema>) {
    return this.write(principal, async (client, current) => {
      checkDevice(current, deviceId);
      await employeeMembership(client, current.user.id, input.outlet_id);
      const state = await lockState(client, current.user.id);
      checkState(state, input.intent, input.expected_state_version);
      const now = await serverNow(client), id = randomUUID(), nonce = randomToken(), expires = new Date(now.getTime() + 60000);
      await client.query('INSERT INTO attendance_private.attendance_challenges (id,employee_id,outlet_id,app_device_id,intent,expected_state_version,nonce,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, current.user.id, input.outlet_id, deviceId, input.intent, input.expected_state_version, nonce, expires]);
      return { challenge_id: id, nonce, expires_at: expires.toISOString(), server_time: now.toISOString(), expected_state_version: input.expected_state_version, state: state.state };
    });
  }
  punch(principal: Principal, headerDevice: string, signature: string | undefined, input: AttendancePunch, bytes: Buffer, requestId: string): Promise<StoredResponse> {
    return this.write(principal, async (client, current) => {
      checkDevice(current, headerDevice);
      if (input.device_id !== headerDevice) throw new HttpError(403, 'DEVICE_NOT_APPROVED', 'The request device does not match the approved session.');
      const device = (await client.query<{ public_key_pem: string }>("SELECT public_key_pem FROM attendance_private.employee_devices WHERE id=$1 AND user_id=$2 AND status='ACTIVE' FOR SHARE", [headerDevice, current.user.id])).rows[0];
      if (!device) throw new HttpError(403, 'DEVICE_NOT_APPROVED', 'The device is no longer approved.');
      verifyAppSignature(device.public_key_pem, input, bytes, signature);
      const hash = bodyHash(bytes);
      const receipt = (await client.query<{ request_hash: string; request_bytes: Buffer; status_code: number; response_json: unknown }>(
        "SELECT * FROM attendance_private.request_receipts WHERE user_id=$1 AND device_id=$2 AND operation='APP_PUNCH' AND idem_key=$3",
        [current.user.id, headerDevice, input.idempotency_key])).rows[0];
      if (receipt) {
        if (receipt.request_hash !== hash || !receipt.request_bytes.equals(bytes)) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'This key was already used with different request bytes.');
        return { status: receipt.status_code, body: receipt.response_json };
      }
      const state = await lockState(client, current.user.id);
      const challenge = await lockChallenge(client, input.challenge_id);
      if (!challenge || challenge.employee_id !== current.user.id || challenge.app_device_id !== headerDevice ||
        challenge.outlet_id !== input.outlet_id || challenge.intent !== input.intent || Number(challenge.expected_state_version) !== input.expected_state_version ||
        challenge.nonce !== input.nonce || challenge.hw_device_id !== null) throw bindingFailure();
      const now = await serverNow(client);
      let result: StoredResponse;
      try {
        checkChallengeAge(challenge, now);
        await employeeMembership(client, current.user.id, input.outlet_id);
        await validateQr(client, this.auth.security, input.qr_token, input.outlet_id, now);
        checkState(state, input.intent, input.expected_state_version);
        const data = punchResultSchema.parse(await transition(client, state, { employeeId: current.user.id, outletId: input.outlet_id,
          membershipId: current.membership!.id, intent: input.intent, expected: input.expected_state_version, source: 'APP',
          appDeviceId: headerDevice, capturedAt: input.captured_at, requestHash: hash, requestId, now }));
        result = { status: 201, body: { data, request_id: requestId } };
      } catch (error) {
        if (!(error instanceof HttpError) || error.status >= 500) throw error;
        result = { status: error.status, body: errorResponseSchema.parse({ error: { code: error.code, message: error.message, retryable: error.retryable, details: error.details }, request_id: requestId }) };
      }
      await consume(client, challenge, now);
      // The user lock serializes same-user receipt insertion across all API pools;
      // PostgreSQL also enforces scoped uniqueness and durable exact bytes.
      await client.query('INSERT INTO attendance_private.request_receipts (user_id,device_id,operation,idem_key,request_hash,request_bytes,status_code,response_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [current.user.id, headerDevice, 'APP_PUNCH', input.idempotency_key, hash, bytes, result.status, JSON.stringify(result.body)]);
      return result;
    });
  }
}
function checkDevice(principal: Principal, id: string): void {
  if (principal.session.device_id !== id) throw new HttpError(403, 'DEVICE_NOT_APPROVED', 'Use the approved session device.');
}
async function outletView(client: PoolClient, id: string) {
  const row = (await client.query('SELECT id,code,name,timezone,active,policy_version FROM attendance_private.outlets WHERE id=$1', [id])).rows[0]!;
  return row;
}
type SessionRecord = { id: string; outlet_id: string; starts_at: Date; ends_at: Date | null; review_status: string };
function sessionView(row: SessionRecord) {
  return attendanceSessionSchema.parse({ id: row.id, outlet_id: row.outlet_id, starts_at: row.starts_at.toISOString(), ends_at: row.ends_at?.toISOString() ?? null,
    duration_seconds: row.ends_at ? Math.floor((row.ends_at.getTime() - row.starts_at.getTime()) / 1000) : null, review_status: row.review_status });
}
type EventRecord = { id: string; employee_id: string; outlet_id: string; intent: string; source: string; effective_at: Date; received_at: Date; captured_at: Date | null; disposition?:string };
function eventView(row: EventRecord) {
  return attendanceEventSchema.parse({ id: row.id, employee_id: row.employee_id, outlet_id: row.outlet_id, intent: row.intent, source: row.source,
    effective_at: row.effective_at.toISOString(), captured_at: row.captured_at?.toISOString() ?? null, received_at: row.received_at.toISOString(), disposition: row.disposition ?? 'ACCEPTED' });
}
