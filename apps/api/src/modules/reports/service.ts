import type { PoolClient } from 'pg';
import { type ReportMetrics, type PageQuery, type User, attendanceEventSchema } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { requireOutlet, type Principal } from '../auth/identity.js';
import { AdminAttendance } from '../attendance/admin.js';
import { serverNow } from '../attendance/engine.js';
import { eventView, hardwareSelect, loadProjection, sessionView, type HardwareRow, type EventRow } from '../attendance/projection.js';

type Day = { date:string; start:Date; end:Date };
type Interval = { employeeId:string|null; id:string; category:'ACCEPTED'|'PENDING'|'REJECTED'|'VOIDED'|'INCOMPLETE'; start:Date; end:Date|null };
export type RangeInput = {outlet_id:string;from_date:string;to_date:string};
export function csvCell(value:unknown):string {
  const text = String(value ?? '');
  // Always quote, and prefix any dangerous first character with a literal apostrophe.
  return '"'+(/^[=+\-@\t\r]/.test(text)?"'"+text:text).replaceAll('"','""')+'"';
}
export function csvRows(rows:unknown[][]) { return rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'; }
export class ReportService {
  constructor(readonly admin:AdminAttendance) {}
  async days(client:PoolClient,input:RangeInput,timezone:string):Promise<Day[]> {
    const count = (Date.parse(input.to_date+'T00:00:00Z')-Date.parse(input.from_date+'T00:00:00Z'))/86400000+1;
    if (count<1 || count>31) throw new HttpError(400,'DATE_RANGE_INVALID','Choose an inclusive range of 1 to 31 local calendar days.');
    return (await client.query<Day>("SELECT to_char(d,'YYYY-MM-DD') AS date,d AT TIME ZONE $3 AS start,(d+INTERVAL '1 day') AT TIME ZONE $3 AS end FROM generate_series($1::date::timestamp,$2::date::timestamp,INTERVAL '1 day') d ORDER BY d",[input.from_date,input.to_date,timezone])).rows;
  }
  async intervals(client:PoolClient,outletId:string,days:Day[],now:Date) {
    const start=days[0]!.start,end=days.at(-1)!.end;
    const sessions = (await client.query('SELECT * FROM attendance_private.attendance_sessions WHERE outlet_id=$1 AND starts_at<$3 AND COALESCE(ends_at,$4)>$2 ORDER BY employee_id,starts_at,id LIMIT 100001',[outletId,start,end,now])).rows;
    if (sessions.length>100000) throw new HttpError(413,'REPORT_TOO_LARGE','Reduce the report date range.');
    const intervals:Interval[] = sessions.map(s=>({id:s.id,employeeId:s.employee_id,category:s.ends_at && s.review_status==='REVIEWED'?'ACCEPTED':'INCOMPLETE',start:s.starts_at,end:s.ends_at}));
    // Pending/rejected captures are paired only when two consecutive observations
    // on the same terminal identify the same employee, category and valid IN/OUT interval.
    const hardware = (await client.query<HardwareRow>(hardwareSelect+'WHERE h.outlet_id=$1 ORDER BY h.device_id,h.sequence LIMIT 100001',[outletId])).rows;
    if (hardware.length>100000) throw new HttpError(413,'REPORT_TOO_LARGE','The live hardware report exceeds its detail limit.');
    let pending:HardwareRow|undefined;
    const quantified = new Set<string>();
    for (const h of hardware) {
      const category = h.current_disposition==='REQUIRES_REVIEW'?'PENDING':h.current_disposition==='REJECTED'?'REJECTED':null;
      const priorCategory = pending?.current_disposition==='REQUIRES_REVIEW'?'PENDING':pending?.current_disposition==='REJECTED'?'REJECTED':null;
      if (category && pending && priorCategory===category && pending.device_id===h.device_id && pending.suggested_employee_id && pending.suggested_employee_id===h.suggested_employee_id && pending.observation.intent==='IN' && h.observation.intent==='OUT' && pending.observation.captured_at && h.observation.captured_at) {
        const from=new Date(pending.observation.captured_at),to=new Date(h.observation.captured_at);
        if (to>from && to<=now) { intervals.push({id:pending.id+':'+h.id,employeeId:h.suggested_employee_id,category,start:from,end:to});quantified.add(pending.id);quantified.add(h.id);pending=undefined;continue; }
      }
      pending=category && h.observation.intent==='IN'?h:undefined;
    }
    // A voided session is an actual former projection, retained in append-only audit.
    // Deduplicate unchanged snapshots; it never enters accepted totals.
    const old = (await client.query<{ id:string; employee_id:string; outlet_id:string; starts_at:string; ends_at:string|null }>("SELECT DISTINCT s->>'id' AS id,c.employee_id,s->>'outlet_id' AS outlet_id,s->>'starts_at' AS starts_at,s->>'ends_at' AS ends_at FROM attendance_private.correction_history c CROSS JOIN LATERAL jsonb_array_elements(c.before_projection->'sessions') s WHERE s->>'outlet_id'=$1 AND s->>'ends_at' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attendance_private.attendance_sessions p WHERE p.id=(s->>'id')::uuid AND p.starts_at=(s->>'starts_at')::timestamptz AND p.ends_at=(s->>'ends_at')::timestamptz) LIMIT 100001",[outletId])).rows;
    if (old.length>100000) throw new HttpError(413,'REPORT_TOO_LARGE','Reduce the report date range.');
    for (const s of old) intervals.push({id:s.id+':'+s.starts_at+':'+s.ends_at,employeeId:s.employee_id,category:'VOIDED',start:new Date(s.starts_at),end:new Date(s.ends_at!)});
    return {intervals,sessions,hardware,quantified};
  }
  async metrics(client:PoolClient,outletId:string,days:Day[],now:Date) {
    const data=await this.intervals(client,outletId,days,now);
    const currentlyIn=Number((await client.query<{count:string}>("SELECT count(*) FROM attendance_private.attendance_state WHERE current_outlet_id=$1 AND state='IN'",[outletId])).rows[0]!.count);
    const reviews=(await client.query<{at:Date;session_id:string|null;ends_at:Date|null}>("SELECT COALESCE((h.observation->>'captured_at')::timestamptz,s.starts_at,r.created_at) AS at,r.session_id,s.ends_at FROM attendance_private.review_items r LEFT JOIN attendance_private.hw_events h ON h.id=r.hw_event_id LEFT JOIN attendance_private.attendance_sessions s ON s.id=r.session_id WHERE r.outlet_id=$1 AND r.status='OPEN'",[outletId])).rows;
    const metrics:ReportMetrics[]=days.map(d=>{
      const result:ReportMetrics={date:d.date,currently_in:currentlyIn,completed_session_count:0,review_count:reviews.filter(r=>r.session_id ? r.at<d.end && (r.ends_at ?? now)>d.start : r.at>=d.start && r.at<d.end).length,accepted_seconds:0,pending_seconds:0,rejected_seconds:0,voided_seconds:0,incomplete_seconds:0,incomplete_session_count:0,unquantified_event_count:0};
      for (const s of data.intervals) {
        const overlap=Math.max(0,Math.min((s.end ?? now).getTime(),d.end.getTime())-Math.max(s.start.getTime(),d.start.getTime()));
        if (!overlap) continue;
        const seconds=Math.floor((Math.min((s.end ?? now).getTime(),d.end.getTime())-s.start.getTime())/1000)-Math.floor((Math.max(s.start.getTime(),d.start.getTime())-s.start.getTime())/1000);
        if (s.category==='ACCEPTED') {result.accepted_seconds+=seconds;result.completed_session_count++;}
        else if (s.category==='PENDING') result.pending_seconds+=seconds;
        else if (s.category==='REJECTED') result.rejected_seconds+=seconds;
        else if (s.category==='VOIDED') result.voided_seconds+=seconds;
        else {result.incomplete_seconds+=seconds;result.incomplete_session_count++;}
      }
      result.unquantified_event_count=data.hardware.filter(h=>['REQUIRES_REVIEW','REJECTED'].includes(h.current_disposition) && !data.quantified.has(h.id) && (h.observation.captured_at ? new Date(h.observation.captured_at):h.received_at)>=d.start && (h.observation.captured_at ? new Date(h.observation.captured_at):h.received_at)<d.end).length;
      return result;
    });
    return {...data,metrics};
  }
  summary(principal:Principal,input:RangeInput) {
    return this.admin.read(principal,async(client)=>{
      const outlet=await this.admin.accounts.outlet(client,input.outlet_id);
      const days=await this.days(client,input,outlet.timezone),now=await serverNow(client);
      return {...input,timezone:outlet.timezone,server_time:now.toISOString(),days:(await this.metrics(client,outlet.id,days,now)).metrics};
    });
  }
  day(principal:Principal,input:PageQuery & {outlet_id:string;date:string;search?:string|undefined}) {
    return this.admin.read(principal,async(client,current)=>{
      requireOutlet(current,input.outlet_id);
      const outlet=await this.admin.accounts.outlet(client,input.outlet_id);
      const days=await this.days(client,{outlet_id:outlet.id,from_date:input.date,to_date:input.date},outlet.timezone),now=await serverNow(client);
      const data=await this.metrics(client,outlet.id,days,now),d=days[0]!;
      const context=['day',current.user.id,outlet.id,input.date,input.search ?? ''].join(':');
      const cursor=this.admin.accounts.pagination.read(input.cursor,context);
      const employees=(await client.query<User>("SELECT u.id,u.login,u.name,u.role,u.active,m.outlet_id,false AS mfa_enrolled,(u.password_hash IS NOT NULL) AS password_set FROM attendance_private.users u JOIN attendance_private.outlet_memberships m ON m.user_id=u.id AND m.valid_until IS NULL WHERE m.outlet_id=$1 AND u.role='EMPLOYEE' AND ($2::uuid IS NULL OR u.id>$2) AND (strpos(lower(u.name),lower($3))>0 OR strpos(u.login,lower($3))>0) AND (EXISTS (SELECT 1 FROM attendance_private.attendance_events e WHERE e.employee_id=u.id AND e.outlet_id=$1 AND e.effective_at>=$4 AND e.effective_at<$5) OR EXISTS (SELECT 1 FROM attendance_private.attendance_sessions s WHERE s.employee_id=u.id AND s.outlet_id=$1 AND s.starts_at<$5 AND COALESCE(s.ends_at,$6)>$4) OR EXISTS (SELECT 1 FROM attendance_private.hw_events h WHERE h.suggested_employee_id=u.id AND h.outlet_id=$1 AND COALESCE((h.observation->>'captured_at')::timestamptz,h.received_at)>=$4 AND COALESCE((h.observation->>'captured_at')::timestamptz,h.received_at)<$5)) ORDER BY u.id LIMIT $7",[outlet.id,cursor?.id ?? null,input.search ?? '',d.start,d.end,now,input.limit+1])).rows;
      const page=this.admin.accounts.pagination.page(employees,input.limit,context);
      const items=[];
      for (const employee of page.items) {
        const events=(await client.query<EventRow>("SELECT e.*,CASE WHEN v.id IS NULL THEN 'ACCEPTED' ELSE 'VOIDED' END AS disposition FROM attendance_private.attendance_events e LEFT JOIN attendance_private.event_decisions v ON v.event_id=e.id WHERE e.employee_id=$1 AND e.outlet_id=$2 AND e.effective_at>=$3 AND e.effective_at<$4 ORDER BY effective_at,id",[employee.id,outlet.id,d.start,d.end])).rows.map(eventView);
        for (const h of data.hardware.filter(h=>h.suggested_employee_id===employee.id && !['ACCEPTED','VOIDED'].includes(h.current_disposition))) {
          const at=h.observation.captured_at ? new Date(h.observation.captured_at):h.received_at;
          if (at>=d.start && at<d.end) events.push(hardwareView(h));
        }
        items.push({employee,sessions:data.sessions.filter(s=>s.employee_id===employee.id).map(sessionView),events:events.sort((a,b)=>(a.effective_at ?? a.captured_at ?? a.received_at).localeCompare(b.effective_at ?? b.captured_at ?? b.received_at))});
      }
      return {outlet_id:outlet.id,timezone:outlet.timezone,server_time:now.toISOString(),metrics:data.metrics[0]!,employees:items,next_cursor:page.next_cursor};
    });
  }
  history(principal:Principal,employeeId:string,input:PageQuery & {month:string}) {
    return this.admin.read(principal,async(client,current)=>{
      const employee=await this.admin.accounts.target(client,current,employeeId,'EMPLOYEE');
      const membership=(await client.query<{outlet_id:string}>('SELECT outlet_id FROM attendance_private.outlet_memberships WHERE user_id=$1 AND valid_until IS NULL',[employee.id])).rows[0]!;
      const outlet=await this.admin.accounts.outlet(client,membership.outlet_id),projection=await loadProjection(client,employee.id);
      const range=(await client.query<{start:Date;end:Date}>("SELECT $1::date::timestamp AT TIME ZONE $2 AS start,($1::date+INTERVAL '1 month')::timestamp AT TIME ZONE $2 AS end",[input.month+'-01',outlet.timezone])).rows[0]!;
      const context=['history',current.user.id,employee.id,input.month,projection.state.projection_version].join(':');
      const cursor=this.admin.accounts.pagination.read(input.cursor,context);
      const observed=projection.events.filter(e=>e.outlet_id===outlet.id && e.effective_at>=range.start && e.effective_at<range.end).map(eventView);
      const hardware=(await client.query<HardwareRow>(hardwareSelect+'WHERE h.suggested_employee_id=$1 AND h.outlet_id=$2',[employee.id,outlet.id])).rows;
      for(const h of hardware) {
        const at=h.observation.captured_at?new Date(h.observation.captured_at):h.received_at;
        if (!['ACCEPTED','VOIDED'].includes(h.current_disposition) && at>=range.start && at<range.end) observed.push(hardwareView(h));
      }
      const at=(e:typeof observed[number])=>e.effective_at ?? e.captured_at ?? e.received_at;
      const rows=observed.sort((a,b)=>at(a).localeCompare(at(b))||a.id.localeCompare(b.id)).filter(e=>!cursor || at(e)>cursor.time! || (at(e)===cursor.time && e.id>cursor.id));
      const items=rows.slice(0,input.limit),last=items.at(-1);
      return {state:projection.before.state,timezone:outlet.timezone,month:input.month,events:items,sessions:projection.sessions.filter(s=>s.outlet_id===outlet.id && s.starts_at<range.end && (!s.ends_at || s.ends_at>range.start)).map(sessionView),next_cursor:rows.length>input.limit && last ? this.admin.accounts.pagination.next(last.id,context,at(last)):null};
    });
  }
  export(principal:Principal,input:RangeInput,requestId:string) {
    return this.admin.read(principal,async(client,current)=>{
      requireOutlet(current,input.outlet_id);
      const outlet=await this.admin.accounts.outlet(client,input.outlet_id),days=await this.days(client,input,outlet.timezone),now=await serverNow(client);
      const data=await this.metrics(client,outlet.id,days,now);
      const employees=(await client.query<{id:string;name:string;login:string}>("SELECT u.id,u.name,u.login FROM attendance_private.users u JOIN attendance_private.outlet_memberships m ON m.user_id=u.id AND m.valid_until IS NULL WHERE m.outlet_id=$1 AND u.role='EMPLOYEE'",[outlet.id])).rows;
      const names=new Map(employees.map(e=>[e.id,e]));
      const rows:unknown[][]=[['schema_version','outlet_id','outlet_name','timezone','local_date','employee_id','employee_name','employee_login','record_id','category','starts_at_utc','ends_at_utc','local_start','local_end','overlap_seconds','source','captured_at_utc','received_at_utc','projection_version','generated_at_utc','request_id']];
      for (const d of days) for (const s of data.intervals) {
        if (s.employeeId && !names.has(s.employeeId)) continue;
        const from=Math.max(s.start.getTime(),d.start.getTime()),to=Math.min((s.end ?? now).getTime(),d.end.getTime());
        if (to<=from) continue;
        const name=names.get(s.employeeId ?? '');
        const session=data.sessions.find(p=>p.id===s.id);
        rows.push(['0.6.0',outlet.id,outlet.name,outlet.timezone,d.date,s.employeeId,name?.name,name?.login,s.id,s.category,s.start.toISOString(),s.end?.toISOString() ?? '',new Date(from).toLocaleString('en-GB',{timeZone:outlet.timezone}),new Date(to).toLocaleString('en-GB',{timeZone:outlet.timezone}),Math.floor((to-s.start.getTime())/1000)-Math.floor((from-s.start.getTime())/1000),'','','',session?.projection_version ?? '',now.toISOString(),requestId]);
      }
      const events=(await client.query<EventRow>("SELECT e.*,CASE WHEN d.id IS NULL THEN 'ACCEPTED' ELSE 'VOIDED' END AS disposition FROM attendance_private.attendance_events e LEFT JOIN attendance_private.event_decisions d ON d.event_id=e.id WHERE outlet_id=$1 AND effective_at>=$2 AND effective_at<$3 ORDER BY effective_at,id LIMIT 100001",[outlet.id,days[0]!.start,days.at(-1)!.end])).rows;
      if (events.length>100000) throw new HttpError(413,'REPORT_TOO_LARGE','Reduce the export range.');
      for (const e of events) if (names.has(e.employee_id)) rows.push(['0.6.0',outlet.id,outlet.name,outlet.timezone,localDate(e.effective_at,outlet.timezone),e.employee_id,names.get(e.employee_id)!.name,names.get(e.employee_id)!.login,e.id,e.disposition,e.effective_at.toISOString(),'','','','',e.source,e.captured_at?.toISOString(),e.received_at.toISOString(),'',now.toISOString(),requestId]);
      for (const h of data.hardware) {
        const at=h.observation.captured_at ? new Date(h.observation.captured_at):h.received_at;
        if (at<days[0]!.start || at>=days.at(-1)!.end || (h.suggested_employee_id && !names.has(h.suggested_employee_id)) || h.current_disposition==='ACCEPTED') continue;
        const name=names.get(h.suggested_employee_id ?? '');
        rows.push(['0.6.0',outlet.id,outlet.name,outlet.timezone,localDate(at,outlet.timezone),h.suggested_employee_id,name?.name,name?.login,h.id,h.current_disposition,'','','','','','HW',h.observation.captured_at,h.received_at.toISOString(),'',now.toISOString(),requestId]);
      }
      if (rows.length>100001) throw new HttpError(413,'REPORT_TOO_LARGE','Reduce the export range.');
      return {csv:csvRows(rows),filename:'Markora-'+outlet.id+'-'+input.from_date+'-'+input.to_date+'.csv'};
    });
  }
}
function hardwareView(h:HardwareRow) { return attendanceEventSchema.parse({id:h.id,employee_id:h.suggested_employee_id,outlet_id:h.outlet_id,intent:h.observation.intent,source:'HW',effective_at:null,captured_at:h.observation.captured_at,received_at:h.received_at.toISOString(),disposition:h.current_disposition}); }
function localDate(date:Date,timezone:string) { const p=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);return ['year','month','day'].map(key=>p.find(v=>v.type===key)!.value).join('-'); }
