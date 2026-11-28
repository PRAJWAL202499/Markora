import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { CorrectionInput, CorrectionCommit, PageQuery } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { equalHash, hashToken } from '../../security/crypto.js';
import { audit } from '../../security/audit.js';
import { AccountService } from '../accounts/service.js';
import { getMembership, getUser, loadPrincipal, requireAdmin, requireOutlet, userView, type Principal } from '../auth/identity.js';
import { serverNow } from './engine.js';
import { eventView, hardwareSelect, loadProjection, prepareProjection, timelineInvalid, type HardwareRow, type EventRow } from './projection.js';

export class AdminAttendance {
  constructor(readonly accounts: AccountService) {}
  get auth() { return this.accounts.auth; }
  read<T>(principal: Principal, operation: (client: PoolClient, current: Principal)=>Promise<T>) {
    return this.auth.database.transaction(async client=>{
      const current = await loadPrincipal(client,principal.session.id); requireAdmin(current);
      return operation(client,current);
    },'REPEATABLE READ');
  }
  timeline(principal: Principal, employeeId: string) {
    return this.read(principal,async (client,current)=>{
      await this.accounts.target(client,current,employeeId,'EMPLOYEE');
      const loaded = await loadProjection(client,employeeId);
      const membership = (await client.query<{ timezone:string }>('SELECT o.timezone FROM attendance_private.outlets o JOIN attendance_private.outlet_memberships m ON m.outlet_id=o.id WHERE m.user_id=$1 AND m.valid_until IS NULL',[employeeId])).rows[0]!;
      // Complete correction timelines are never disclosed across unauthorized outlets.
      for (const event of loaded.events) requireOutlet(current,event.outlet_id);
      return {...loaded.before,timezone:membership.timezone};
    });
  }
  preview(principal: Principal, employeeId: string, input: CorrectionInput) {
    return this.accounts.run(principal,false,true,async (client,current)=>{
      await this.accounts.target(client,current,employeeId,'EMPLOYEE');
      const now = await serverNow(client), proposed = await prepareProjection(client,current,employeeId,input,now);
      const expires = now.getTime()+300000;
      const normalized={projection_version:input.projection_version,operations:input.operations,reason:input.reason};
      const payload = Buffer.from(JSON.stringify({ actor:current.user.id,employee:employeeId,hash:hashToken(JSON.stringify(normalized)),expires })).toString('base64url');
      const token = payload+'.'+this.auth.security.keyedHash('correction-preview',payload);
      await client.query('INSERT INTO attendance_private.correction_holds(preview_hash,employee_id,actor_id,expires_at) VALUES($1,$2,$3,$4) ON CONFLICT(preview_hash) DO NOTHING',[hashToken(token),employeeId,current.user.id,new Date(expires)]);
      return { preview_token:token,expires_at:new Date(expires).toISOString(),projection_version:input.projection_version,reason:input.reason,operations:input.operations,before:proposed.before,after:proposed.after,changes_current_state:proposed.changes,warnings:proposed.after.state.state==='IN'?['The resulting session remains open. No departure time is inferred.']:[] };
    });
  }
  commit(principal: Principal, employeeId: string, input: CorrectionCommit, requestId: string) {
    return this.accounts.run(principal,false,true,async (client,current)=>{
      await this.accounts.target(client,current,employeeId,'EMPLOYEE');
      const hash = hashToken(JSON.stringify(input));
      const receipt = (await client.query<{ request_hash:string; result:unknown }>('SELECT request_hash,result FROM attendance_private.correction_receipts WHERE actor_id=$1 AND employee_id=$2 AND idem_key=$3',[current.user.id,employeeId,input.idempotency_key])).rows[0];
      if (receipt) {
        if (receipt.request_hash!==hash) throw new HttpError(409,'IDEMPOTENCY_CONFLICT','This correction key was used for a different request.');
        return receipt.result;
      }
      const correction = { projection_version:input.projection_version,operations:input.operations,reason:input.reason };
      const now = await serverNow(client);
      this.verifyPreview(input.preview_token,current.user.id,employeeId,correction,now);
      const proposed = await prepareProjection(client,current,employeeId,correction,now);
      if (proposed.changes && !input.acknowledge_current_state_change) throw timelineInvalid('Explicitly acknowledge the change to the employee’s current IN/OUT state or open session.');
      const decisionIds:string[] = [];
      for (const plan of proposed.plans) {
        if (plan.operation.kind==='VOID_EVENT') {
          const decision = randomUUID();
          await client.query("INSERT INTO attendance_private.event_decisions (id,event_id,disposition,actor_id,reason) VALUES ($1,$2,'VOIDED',$3,$4)",[decision,plan.event!.id,current.user.id,input.reason]);
          decisionIds.push(decision);
          if (plan.event!.source==='HW') {
            const hardware = (await client.query<HardwareRow>(hardwareSelect+'WHERE h.device_id=$1 AND h.event_id=$2',[plan.event!.hw_device_id,plan.event!.hw_event_id])).rows[0]!;
            decisionIds.push((await this.appendHardware(client,current,hardware,'VOIDED',plan.event!.id,input.reason)).id);
          }
        } else if (plan.operation.kind==='REJECT_HW') decisionIds.push((await this.appendHardware(client,current,plan.hardware!,'REJECTED',null,input.reason)).id);
        else {
          const e = plan.event!;
          await client.query('INSERT INTO attendance_private.attendance_events (id,employee_id,outlet_id,membership_id,intent,source,effective_at,received_at,captured_at,hw_device_id,hw_event_id,binding_id,request_hash,state_version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',[e.id,e.employee_id,e.outlet_id,e.membership_id,e.intent,e.source,e.effective_at,e.received_at,e.captured_at,e.hw_device_id,e.hw_event_id,e.binding_id,hash,Math.max(1,proposed.after.state.state_version)]);
          if (plan.hardware) decisionIds.push((await this.appendHardware(client,current,plan.hardware,'ACCEPTED',e.id,input.reason)).id);
          else decisionIds.push(e.id);
          await client.query('UPDATE attendance_private.outlets SET first_accepted_at=COALESCE(first_accepted_at,$2) WHERE id=$1',[e.outlet_id,e.effective_at]);
        }
      }
      await client.query('DELETE FROM attendance_private.attendance_sessions WHERE employee_id=$1',[employeeId]);
      for (const s of proposed.rebuilt) await client.query('INSERT INTO attendance_private.attendance_sessions (id,employee_id,outlet_id,in_event_id,out_event_id,starts_at,ends_at,projection_version,review_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',[s.id,s.employee_id,s.outlet_id,s.in_event_id,s.out_event_id,s.starts_at,s.ends_at,proposed.after.state.projection_version,s.review_status]);
      const last = proposed.accepted.at(-1);
      await client.query('UPDATE attendance_private.attendance_state SET state=$2,version=$3,projection_version=$4,open_session_id=$5,current_outlet_id=$6,last_accepted_at=$7 WHERE employee_id=$1',[employeeId,proposed.after.state.state,proposed.after.state.state_version,proposed.after.state.projection_version,proposed.after.state.open_session_id,last?.outlet_id ?? null,last?.effective_at ?? null]);
      await client.query("UPDATE attendance_private.review_items SET status='RESOLVED' WHERE employee_id=$1 AND session_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attendance_private.attendance_sessions s WHERE s.id=review_items.session_id AND s.ends_at IS NULL)",[employeeId]);
      const historyId = randomUUID();
      await client.query('INSERT INTO attendance_private.correction_history (id,actor_id,employee_id,projection_version,reason,operations,before_projection,after_projection) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',[historyId,current.user.id,employeeId,proposed.after.state.projection_version,input.reason,JSON.stringify(input.operations),JSON.stringify(proposed.before),JSON.stringify(proposed.after)]);
      await audit(client,{actorType:'USER',actorId:current.user.id,action:'ATTENDANCE_RECONCILED',targetId:employeeId,outletId:last?.outlet_id ?? current.membership?.outlet_id ?? null,reason:input.reason,metadata:{correction_id:historyId,projection_version:proposed.after.state.projection_version,changes_current_state:proposed.changes},requestId});
      const result = {decision_ids:decisionIds,state:proposed.after.state};
      await client.query('INSERT INTO attendance_private.correction_receipts (actor_id,employee_id,idem_key,request_hash,result) VALUES ($1,$2,$3,$4,$5)',[current.user.id,employeeId,input.idempotency_key,hash,JSON.stringify(result)]);
      await client.query('UPDATE attendance_private.correction_holds SET resolved_at=$2 WHERE preview_hash=$1',[hashToken(input.preview_token),now]);
      return result;
    });
  }
  private verifyPreview(token:string, actor:string, employee:string, correction:CorrectionInput, now:Date) {
    try {
      const [payload,signature,extra] = token.split('.');
      if (!payload || !signature || extra || !equalHash(signature,this.auth.security.keyedHash('correction-preview',payload))) throw new Error();
      const data: unknown = JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
      if (typeof data!=='object' || !data || !('actor' in data) || data.actor!==actor || !('employee' in data) || data.employee!==employee || !('hash' in data) || data.hash!==hashToken(JSON.stringify(correction)) || !('expires' in data) || typeof data.expires!=='number') throw new Error();
      if (data.expires<=now.getTime()) throw new HttpError(409,'PREVIEW_EXPIRED','This preview expired. Preview the intended correction again.');
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(409,'PREVIEW_INVALID','The preview does not match this correction. Preview the intended changes again.');
    }
  }
  async appendHardware(client:PoolClient,current:Principal,hardware:HardwareRow,disposition:'ACCEPTED'|'REJECTED'|'VOIDED',eventId:string|null,reason:string) {
    const row = (await client.query('INSERT INTO attendance_private.hw_event_decisions (id,hw_event_id,disposition,attendance_event_id,actor_id,reason,previous_decision_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',[randomUUID(),hardware.id,disposition,eventId,current.user.id,reason,hardware.decision_id])).rows[0]!;
    await client.query("UPDATE attendance_private.review_items SET status='RESOLVED' WHERE hw_event_id=$1",[hardware.id]);
    return decisionView(row);
  }
  reviews(principal:Principal,query:PageQuery & {outlet_id:string;status:string}) {
    return this.read(principal,async(client,current)=>{
      requireOutlet(current,query.outlet_id);
      const context = ['reviews',current.user.id,query.outlet_id,query.status].join(':');
      const cursor = this.accounts.pagination.read(query.cursor,context);
      const rows = (await client.query(reviewSelect+"WHERE r.outlet_id=$1 AND ($2='ALL' OR r.status=$2) AND ($3::uuid IS NULL OR r.id>$3) ORDER BY r.id LIMIT $4",[query.outlet_id,query.status,cursor?.id ?? null,query.limit+1])).rows.map(reviewView);
      return this.accounts.pagination.page(rows,query.limit,context);
    });
  }
  detail(principal:Principal,reviewId:string) {
    return this.read(principal,async(client,current)=>{
      const row = (await client.query(reviewSelect+'WHERE r.id=$1',[reviewId])).rows[0];
      if (!row) throw new HttpError(404,'RESOURCE_NOT_FOUND','The review was not found.');
      requireOutlet(current,row.outlet_id);
      const h = row.hw_event_id ? (await client.query<HardwareRow>(hardwareSelect+'WHERE h.id=$1',[row.hw_event_id])).rows[0]! : null;
      const decisions = h ? (await client.query('SELECT * FROM attendance_private.hw_event_decisions WHERE hw_event_id=$1 ORDER BY created_at,id',[h.id])).rows.map(decisionView) : [];
      const identity = h?.suggested_employee_id ? await getUser(client,h.suggested_employee_id):null;
      const membership = identity ? await getMembership(client,identity.id):null;
      const employee = identity && (current.user.role==='SUPER_ADMIN' || membership?.outlet_id===current.membership?.outlet_id) ? await userView(client,identity):null;
      const event = h?.attendance_event_id ? (await client.query<EventRow>("SELECT e.*,CASE WHEN d.id IS NULL THEN 'ACCEPTED' ELSE 'VOIDED' END AS disposition FROM attendance_private.attendance_events e LEFT JOIN attendance_private.event_decisions d ON d.event_id=e.id WHERE e.id=$1",[h.attendance_event_id])).rows[0]:null;
      return {review:reviewView(row),hardware_event:h?.observation ?? null,hardware_device_id:h?.device_id ?? null,received_at:h?.received_at.toISOString() ?? null,canonical_payload:h?.canonical_payload ?? null,payload_hash:h?.payload_hash ?? null,binding_id:h?.binding_id ?? null,suggested_employee:employee,current_disposition:h?.current_disposition ?? null,linked_attendance_event:event ? eventView(event):null,decisions,warnings:[row.cause,...(!h?.suggested_employee_id && h ? ['Identity is unverified. Reject this capture or add independently verified attendance through a correction.']:[])]};
    });
  }
  reject(principal:Principal,eventId:string,reason:string,requestId:string) {
    return this.accounts.run(principal,false,true,async(client,current)=>{
      const h = (await client.query<HardwareRow>(hardwareSelect+'WHERE h.id=$1',[eventId])).rows[0];
      if (!h) throw new HttpError(404,'RESOURCE_NOT_FOUND','The observation was not found.');
      requireOutlet(current,h.outlet_id);
      if (h.current_disposition!=='REQUIRES_REVIEW') throw timelineInvalid('This observation already has a decision. Reload the review.');
      const result = await this.appendHardware(client,current,h,'REJECTED',null,reason);
      await audit(client,{actorType:'USER',actorId:current.user.id,action:'HARDWARE_REJECTED',targetId:h.id,outletId:h.outlet_id,reason,requestId});
      return result;
    });
  }
  resolve(principal:Principal,reviewId:string,reason:string,requestId:string) {
    return this.accounts.run(principal,false,true,async(client,current)=>{
      const row = (await client.query(reviewSelect+'WHERE r.id=$1',[reviewId])).rows[0];
      if (!row) throw new HttpError(404,'RESOURCE_NOT_FOUND','The review was not found.');
      requireOutlet(current,row.outlet_id);
      if (row.hw_event_id) {
        const h = (await client.query<HardwareRow>(hardwareSelect+'WHERE h.id=$1',[row.hw_event_id])).rows[0]!;
        if (h.current_disposition==='REQUIRES_REVIEW') throw timelineInvalid('Accept through a correction or reject the observation before resolving its warning.');
      }
      await client.query('INSERT INTO attendance_private.review_notes (id,review_id,actor_id,reason) VALUES ($1,$2,$3,$4)',[randomUUID(),reviewId,current.user.id,reason]);
      await client.query("UPDATE attendance_private.review_items SET status='RESOLVED' WHERE id=$1",[reviewId]);
      await audit(client,{actorType:'USER',actorId:current.user.id,action:'REVIEW_RESOLVED',targetId:reviewId,outletId:row.outlet_id,reason,requestId});
      return reviewView({...row,status:'RESOLVED',note:reason});
    });
  }
}
const reviewSelect = 'SELECT r.*,n.reason AS note FROM attendance_private.review_items r LEFT JOIN LATERAL (SELECT reason FROM attendance_private.review_notes WHERE review_id=r.id ORDER BY created_at DESC,id DESC LIMIT 1) n ON true ';
function reviewView(row: {id:string;outlet_id:string;employee_id:string|null;hw_event_id:string|null;session_id:string|null;cause:string;status:string;created_at:Date;note:string|null}) {
  return {id:row.id,outlet_id:row.outlet_id,employee_id:row.employee_id,event_id:row.hw_event_id,session_id:row.session_id,type:row.cause,status:row.status,created_at:row.created_at.toISOString(),note:row.note ?? null};
}
function decisionView(row: {id:string;disposition:string;attendance_event_id:string|null;previous_decision_id:string|null;reason:string;actor_id:string;created_at:Date}) {
  return {id:row.id,disposition:row.disposition,attendance_event_id:row.attendance_event_id,previous_decision_id:row.previous_decision_id,reason:row.reason,actor_id:row.actor_id,created_at:row.created_at.toISOString()};
}
