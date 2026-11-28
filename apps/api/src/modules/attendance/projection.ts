import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { attendanceEventSchema, attendanceSessionSchema, type Projection, type CorrectionInput, type CorrectionOperation } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { requireOutlet, type Principal } from '../auth/identity.js';
import { lockState, type StateRow } from './engine.js';

export const timelineInvalid = (message: string) => new HttpError(409, 'TIMELINE_INVALID', message);
export type EventRow = { id: string; employee_id: string; outlet_id: string; membership_id: string; intent: 'IN'|'OUT'; source: 'APP'|'HW'|'ADMIN'; effective_at: Date; captured_at: Date|null; received_at: Date; hw_device_id: string|null; hw_event_id: string|null; binding_id: string|null; disposition: 'ACCEPTED'|'VOIDED' };
export type HardwareRow = { id: string; device_id: string; event_id: string; outlet_id: string; suggested_employee_id: string|null; binding_id: string|null; observation: { intent: 'IN'|'OUT'; captured_at: string|null; supersedes_event_id?: string }; received_at: Date; canonical_payload: string; payload_hash: string; ingestion_disposition: string; current_disposition: string; attendance_event_id: string|null; decision_id: string|null };
export const hardwareSelect = 'SELECT h.*,COALESCE(d.disposition,h.ingestion_disposition) AS current_disposition,COALESCE(d.attendance_event_id,h.attendance_event_id) AS attendance_event_id,d.id AS decision_id FROM attendance_private.hw_events h LEFT JOIN LATERAL (SELECT * FROM attendance_private.hw_event_decisions WHERE hw_event_id=h.id ORDER BY created_at DESC,id DESC LIMIT 1) d ON true ';
export function stableId(seed: string): string {
  const s = createHash('sha256').update(seed).digest('hex');
  return s.slice(0,8)+'-'+s.slice(8,12)+'-4'+s.slice(13,16)+'-a'+s.slice(17,20)+'-'+s.slice(20,32);
}
export function eventView(row: EventRow) {
  return attendanceEventSchema.parse({ id: row.id, employee_id: row.employee_id, outlet_id: row.outlet_id, intent: row.intent, source: row.source, effective_at: row.effective_at.toISOString(), captured_at: row.captured_at?.toISOString() ?? null, received_at: row.received_at.toISOString(), disposition: row.disposition });
}
export function sessionView(row: { id: string; outlet_id: string; starts_at: Date; ends_at: Date|null; review_status: string }) {
  return attendanceSessionSchema.parse({ id: row.id, outlet_id: row.outlet_id, starts_at: row.starts_at.toISOString(), ends_at: row.ends_at?.toISOString() ?? null, duration_seconds: row.ends_at ? Math.floor((row.ends_at.getTime()-row.starts_at.getTime())/1000) : null, review_status: row.review_status });
}
export function stateView(row: StateRow) { return { state: row.state, state_version: Number(row.version), projection_version: Number(row.projection_version), open_session_id: row.open_session_id }; }
export async function loadProjection(client: PoolClient, employeeId: string, lock = false) {
  const state = lock ? await lockState(client, employeeId) : (await client.query<StateRow>('SELECT * FROM attendance_private.attendance_state WHERE employee_id=$1',[employeeId])).rows[0]!;
  const events = (await client.query<EventRow>("SELECT e.*,CASE WHEN d.id IS NULL THEN 'ACCEPTED' ELSE 'VOIDED' END AS disposition FROM attendance_private.attendance_events e LEFT JOIN attendance_private.event_decisions d ON d.event_id=e.id WHERE employee_id=$1 ORDER BY effective_at,id LIMIT 10001", [employeeId])).rows;
  if (events.length > 10000) throw new HttpError(413,'TIMELINE_TOO_LARGE','This retained timeline exceeds the correction limit. Contact support.');
  const sessions = (await client.query('SELECT * FROM attendance_private.attendance_sessions WHERE employee_id=$1 ORDER BY starts_at,id',[employeeId])).rows;
  const before: Projection = { state: stateView(state), events: events.map(eventView), sessions: sessions.map(sessionView) };
  return { state, events, sessions, before };
}
export async function membershipAt(client: PoolClient, employeeId: string, outletId: string|null, when: Date, current: Principal) {
  if((await client.query('SELECT id FROM attendance_private.purged_session_guards WHERE employee_id=$1 AND starts_at<=$2 AND ends_at>=$2 LIMIT 1',[employeeId,when])).rowCount)throw timelineInvalid('This time belongs to a purged interval. Historical CSVs are download-only.');
  const membership = (await client.query<{ id: string; outlet_id: string }>('SELECT id,outlet_id FROM attendance_private.outlet_memberships WHERE user_id=$1 AND valid_from<=$2 AND (valid_until IS NULL OR valid_until>$2) AND ($3::uuid IS NULL OR outlet_id=$3)',[employeeId,when,outletId])).rows[0];
  if (!membership) throw timelineInvalid('The reviewed time is outside this employee’s outlet assignment.');
  requireOutlet(current,membership.outlet_id);
  return membership;
}
export async function prepareProjection(client: PoolClient, current: Principal, employeeId: string, input: CorrectionInput, now: Date) {
  const loaded = await loadProjection(client,employeeId,true);
  if (Number(loaded.state.projection_version) !== input.projection_version) throw new HttpError(409,'PROJECTION_CONFLICT','Attendance changed since this preview. Reload the timeline and preview your intended changes again.',false,{ projection_version: Number(loaded.state.projection_version) });
  for (const event of loaded.events) requireOutlet(current,event.outlet_id);
  const events = loaded.events.map(e=>({...e})), targets = new Set<string>();
  const plans: { operation: CorrectionOperation; hardware?: HardwareRow; event?: EventRow }[] = [];
  for (const [index, operation] of input.operations.entries()) {
    if ('target_id' in operation) {
      if (targets.has(operation.target_id)) throw timelineInvalid('An observation may be changed only once in a correction.');
      targets.add(operation.target_id);
    }
    if (operation.kind === 'VOID_EVENT') {
      const event = events.find(e=>e.id===operation.target_id);
      if (!event) throw new HttpError(404,'RESOURCE_NOT_FOUND','The attendance event was not found.');
      if (event.disposition !== 'ACCEPTED') throw timelineInvalid('This event is already voided.');
      event.disposition = 'VOIDED';
      plans.push({ operation,event });
    } else if (operation.kind === 'REJECT_HW' || operation.kind === 'ACCEPT_HW') {
      const hardware = (await client.query<HardwareRow>(hardwareSelect+'WHERE h.id=$1',[operation.target_id])).rows[0];
      if (!hardware || hardware.suggested_employee_id!==employeeId) throw new HttpError(404,'RESOURCE_NOT_FOUND','This hardware observation does not belong to the employee.');
      requireOutlet(current,hardware.outlet_id);
      if (hardware.current_disposition!=='REQUIRES_REVIEW') throw timelineInvalid('This observation already has a decision. Reload its review.');
      if (operation.kind==='REJECT_HW') { plans.push({operation,hardware}); continue; }
      const when = new Date(operation.effective_at);
      if (when>now) throw timelineInvalid('An attendance time cannot be in the future.');
      const membership = await membershipAt(client,employeeId,hardware.outlet_id,when,current);
      const event: EventRow = { id: stableId(employeeId+':'+input.projection_version+':'+index), employee_id:employeeId, outlet_id:membership.outlet_id, membership_id:membership.id, intent:hardware.observation.intent, source:'HW', effective_at:when, captured_at:hardware.observation.captured_at ? new Date(hardware.observation.captured_at):null, received_at:hardware.received_at, hw_device_id:hardware.device_id, hw_event_id:hardware.event_id, binding_id:hardware.binding_id, disposition:'ACCEPTED' };
      events.push(event); plans.push({operation,hardware,event});
    } else {
      const when = new Date(operation.effective_at);
      if (when>now) throw timelineInvalid('An attendance time cannot be in the future.');
      const membership = await membershipAt(client,employeeId,null,when,current);
      const event: EventRow = { id:stableId(employeeId+':'+input.projection_version+':'+index),employee_id:employeeId,outlet_id:membership.outlet_id,membership_id:membership.id,intent:operation.intent,source:'ADMIN',effective_at:when,captured_at:null,received_at:now,hw_device_id:null,hw_event_id:null,binding_id:null,disposition:'ACCEPTED' };
      events.push(event); plans.push({operation,event});
    }
  }
  const accepted = events.filter(e=>e.disposition==='ACCEPTED').sort((a,b)=>a.effective_at.getTime()-b.effective_at.getTime() || a.id.localeCompare(b.id));
  const observations = (await client.query<HardwareRow>(hardwareSelect+'WHERE h.suggested_employee_id=$1',[employeeId])).rows;
  const acceptedHardware = new Set(accepted.filter(e=>e.hw_event_id).map(e=>e.hw_device_id+':'+e.hw_event_id));
  for (const h of observations) if (h.observation.supersedes_event_id && acceptedHardware.has(h.device_id+':'+h.event_id) && acceptedHardware.has(h.device_id+':'+h.observation.supersedes_event_id)) throw timelineInvalid('Linked superseding observations cannot both be accepted.');
  const sessions: { id:string; employee_id:string; outlet_id:string; in_event_id:string; out_event_id:string|null; starts_at:Date; ends_at:Date|null; review_status:string }[] = [];
  let previous: EventRow|undefined, open: typeof sessions[number]|undefined;
  for (const event of accepted) {
    if (previous && event.effective_at<=previous.effective_at) throw timelineInvalid('Accepted attendance times must be distinct and strictly ordered.');
    if (event.intent==='IN') {
      if (open) throw timelineInvalid('The timeline contains consecutive IN events or overlapping sessions.');
      const existing = loaded.sessions.find(s=>s.in_event_id===event.id);
      open = { id:existing?.id ?? stableId('session:'+event.id),employee_id:employeeId,outlet_id:event.outlet_id,in_event_id:event.id,out_event_id:null,starts_at:event.effective_at,ends_at:null,review_status:existing?.review_status==='FLAGGED'?'FLAGGED':'INCOMPLETE' };
      sessions.push(open);
    } else {
      if (!open) throw timelineInvalid('An OUT must follow an IN.');
      if (event.outlet_id!==open.outlet_id) throw timelineInvalid('A session cannot cross outlet assignments.');
      open.out_event_id=event.id; open.ends_at=event.effective_at; open.review_status='REVIEWED'; open=undefined;
    }
    previous=event;
  }
  const state = open?'IN':'OUT', changes = state!==loaded.state.state || (open?.id ?? null)!==loaded.state.open_session_id;
  for(const s of sessions)if((await client.query('SELECT id FROM attendance_private.purged_session_guards WHERE employee_id=$1 AND starts_at<COALESCE($3,\'infinity\'::timestamptz) AND ends_at>$2 LIMIT 1',[employeeId,s.starts_at,s.ends_at])).rowCount)throw timelineInvalid('This correction overlaps a purged interval. Historical CSVs are download-only.');
  const after: Projection = { state:{ state, state_version:Number(loaded.state.version)+(changes?1:0),projection_version:input.projection_version+1,open_session_id:open?.id ?? null },events:events.sort((a,b)=>a.effective_at.getTime()-b.effective_at.getTime()||a.id.localeCompare(b.id)).map(eventView),sessions:sessions.map(sessionView) };
  if (!Number.isSafeInteger(after.state.state_version) || !Number.isSafeInteger(after.state.projection_version)) throw timelineInvalid('Attendance version capacity reached. Contact support.');
  return { ...loaded, after, plans, rebuilt:sessions, accepted, changes };
}
