import type { PoolClient } from 'pg';
import { csvRows } from '../reports/service.js';
import { ArchiveError, MAX_ARCHIVE_BYTES, sha256 } from './dropbox.js';

export const ARCHIVE_SCHEMA_VERSION = 'markora.attendance.csv.v1';
export const SOURCE_PROJECTION_VERSION = 'markora.attendance.projection.v1';
export type ArchiveOutlet = { id: string; code: string; name: string; timezone: string };
export type ArchiveDay = { date: string; start: Date; end: Date; purge_not_before: Date };
export const RECORD_FIELDS = ['record_type','record_id','employee_id','employee_code','employee_name','session_id','in_event_id','out_event_id','event_id','hardware_receipt_id','hardware_event_id','hardware_device_id','hardware_sequence','sensor_epoch','sensor_slot','binding_revision','capture_mode','time_quality','intent','source','status','review_status','effective_at_utc','captured_at_utc','received_at_utc','starts_at_utc','ends_at_utc','local_start','local_end','overlap_seconds','projection_version','decision_id','previous_decision_id','actor_id','decision_at_utc','reason','correction_id','correction_side'] as const;
type Field = typeof RECORD_FIELDS[number];
export type ArchiveRecord = { values: Record<Field,string>; dependencies: string[] };
const BASE_FIELDS = ['schema_version','source_projection','outlet_id','outlet_code','outlet_name','timezone','local_date','generated_as_of_utc'] as const;
export const ARCHIVE_HEADER = [...BASE_FIELDS,...RECORD_FIELDS,'escaped_fields'];
export function localDate(value: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA',{ timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit' }).formatToParts(value);
  return ['year','month','day'].map(key=>parts.find(p=>p.type===key)!.value).join('-');
}
export function localTimestamp(value: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB',{ timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',fractionalSecondDigits:3 }).formatToParts(value);
  const part = (key:string)=>parts.find(p=>p.type===key)!.value;
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}.${part('fractionalSecond')}`;
}
export function makeRecord(values: Partial<Record<Field,unknown>>, dependencies: string[] = []): ArchiveRecord {
  return { values: Object.fromEntries(RECORD_FIELDS.map(field=>[field,values[field] === null || values[field] === undefined ? '' : String(values[field])])) as Record<Field,string>, dependencies };
}
export function recordKey(record: ArchiveRecord) { return record.values.record_type+':'+record.values.record_id; }
export function serializeArchive(outlet: ArchiveOutlet, day: ArchiveDay, input: ArchiveRecord[]) {
  const records = [...input].sort((a,b)=>Buffer.compare(Buffer.from(recordKey(a)),Buffer.from(recordKey(b))));
  if (records.length > 100000) throw new ArchiveError('ARCHIVE_TOO_LARGE');
  if (new Set(records.map(recordKey)).size !== records.length) throw new ArchiveError('ARCHIVE_DUPLICATE_RECORD');
  const base = [ARCHIVE_SCHEMA_VERSION,'',outlet.id,outlet.code,outlet.name,outlet.timezone,day.date,day.end.toISOString()];
  const rows = records.map(record=>[...base,...RECORD_FIELDS.map(field=>record.values[field]),'']);
  const projection = SOURCE_PROJECTION_VERSION+':'+sha256(csvRows([ARCHIVE_HEADER,...rows]));
  for (const row of rows) {
    row[1] = projection;
    row[row.length-1] = ARCHIVE_HEADER.filter((_,index)=>/^[=+\-@\t\r]/.test(row[index] ?? '')).join('|');
  }
  const bytes = Buffer.from(csvRows([ARCHIVE_HEADER,...rows]),'utf8');
  if (bytes.length > MAX_ARCHIVE_BYTES) throw new ArchiveError('ARCHIVE_TOO_LARGE');
  return { bytes, sha256:sha256(bytes), rowCount:records.length, sourceProjection:projection, records };
}
// Strict parser for our verified, fully quoted UTF-8/CRLF v1 files only.
export function parseArchive(bytes: Buffer, outlet: ArchiveOutlet, day: ArchiveDay): ArchiveRecord[] {
  let text: string;
  try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes); } catch { throw new ArchiveError('ARCHIVE_CSV_INVALID'); }
  const rows: string[][] = [];
  let i = 0;
  while (i < text.length) {
    const row: string[] = [];
    for (;;) {
      if (text[i++] !== '"') throw new ArchiveError('ARCHIVE_CSV_INVALID');
      let cell = '', closed = false;
      while (i < text.length) {
        const char = text[i++]!;
        if (char !== '"') cell += char;
        else if (text[i] === '"') { cell+='"';i++; }
        else { closed=true;break; }
      }
      if (!closed) throw new ArchiveError('ARCHIVE_CSV_INVALID');
      row.push(cell);
      if (text[i] === ',') { i++;continue; }
      if (text.slice(i,i+2) !== '\r\n') throw new ArchiveError('ARCHIVE_CSV_INVALID');
      i+=2;break;
    }
    rows.push(row);
  }
  if (JSON.stringify(rows.shift()) !== JSON.stringify(ARCHIVE_HEADER)) throw new ArchiveError('ARCHIVE_SCHEMA_UNSUPPORTED');
  return rows.map(row=>{
    if (row.length !== ARCHIVE_HEADER.length) throw new ArchiveError('ARCHIVE_CSV_INVALID');
    for (const field of row.at(-1)!.split('|').filter(Boolean)) {
      const index = ARCHIVE_HEADER.indexOf(field as typeof ARCHIVE_HEADER[number]);
      if (index < 0 || !/^'[=+\-@\t\r]/.test(row[index]!)) throw new ArchiveError('ARCHIVE_CSV_INVALID');
      row[index] = row[index]!.slice(1);
    }
    if (row[0] !== ARCHIVE_SCHEMA_VERSION || row[2] !== outlet.id || row[3] !== outlet.code || row[5] !== outlet.timezone || row[6] !== day.date || row[7] !== day.end.toISOString()) throw new ArchiveError('ARCHIVE_CSV_INVALID');
    return makeRecord(Object.fromEntries(RECORD_FIELDS.map((field,index)=>[field,row[BASE_FIELDS.length+index]])));
  });
}
type SourceEvent = { id:string; employee_id:string; outlet_id:string; employee_code:string; employee_name:string; intent:string; source:string; disposition:string; effective_at:Date; captured_at:Date|null; received_at:Date; state_version:string };
type SourceSession = { id:string; employee_id:string; outlet_id:string; employee_code:string; employee_name:string; in_event_id:string; out_event_id:string|null; starts_at:Date; ends_at:Date|null; review_status:string; projection_version:string };
type SourceHardware = { id:string; event_id:string; device_id:string; sequence:string; suggested_employee_id:string|null; employee_code:string|null; employee_name:string|null; received_at:Date; observation:{intent:string;captured_at:string|null;sensor_epoch:number;slot:number;binding_revision:number;capture_mode:string;time_quality:string}; current_disposition:string; attendance_event_id:string|null };
type SnapshotEvent = {id:string;outlet_id:string;intent:string;source:string;effective_at:string|null;captured_at:string|null;received_at:string;disposition:string};
type SnapshotSession = {id:string;outlet_id:string;starts_at:string;ends_at:string|null;review_status:string};
export type CorrectionRow = {id:string;employee_id:string;employee_code:string;employee_name:string;actor_id:string;reason:string;projection_version:string;created_at:Date;operations:({kind:string;target_id?:string;intent?:string;effective_at?:string})[];before_projection:{events:SnapshotEvent[];sessions:SnapshotSession[]};after_projection:{events:SnapshotEvent[];sessions:SnapshotSession[]}};
const iso = (value:Date|null)=>value?.toISOString() ?? '';
export function overlap(start:Date,end:Date|null,day:ArchiveDay) {
  const from=Math.max(start.getTime(),day.start.getTime()),to=Math.min((end ?? day.end).getTime(),day.end.getTime());
  return to>from ? Math.floor((to-start.getTime())/1000)-Math.floor((from-start.getTime())/1000) : 0;
}
export async function archiveDay(client:PoolClient,date:string,timezone:string):Promise<ArchiveDay> {
  const row=(await client.query<{start:Date;end:Date;purge_not_before:Date}>("SELECT $1::date::timestamp AT TIME ZONE $2 AS start,attendance_private.archive_day_end($1::date,$2) AS end,attendance_private.archive_purge_deadline($1::date,$2) AS purge_not_before",[date,timezone])).rows[0]!;
  return {date,...row};
}
async function bounded<T extends pgRow>(client:PoolClient,sql:string,args:unknown[]):Promise<T[]> {
  const rows=(await client.query<T>(sql+' LIMIT 100001',args)).rows;
  if(rows.length>100000) throw new ArchiveError('ARCHIVE_TOO_LARGE');
  return rows;
}
type pgRow = Record<string,unknown>;
export async function loadArchiveRecords(client:PoolClient,outlet:ArchiveOutlet,day:ArchiveDay):Promise<ArchiveRecord[]> {
  const sessions=await bounded<SourceSession>(client,"SELECT s.*,u.login AS employee_code,u.name AS employee_name FROM attendance_private.attendance_sessions s JOIN attendance_private.users u ON u.id=s.employee_id WHERE s.outlet_id=$1 AND s.starts_at<$3 AND COALESCE(s.ends_at,$3)>$2 ORDER BY s.id",[outlet.id,day.start,day.end]);
  const endpoints=sessions.flatMap(s=>[s.in_event_id,...(s.out_event_id?[s.out_event_id]:[])]);
  const events=await bounded<SourceEvent>(client,"SELECT e.*,u.login AS employee_code,u.name AS employee_name,CASE WHEN d.id IS NULL THEN 'ACCEPTED' ELSE 'VOIDED' END AS disposition FROM attendance_private.attendance_events e JOIN attendance_private.users u ON u.id=e.employee_id LEFT JOIN attendance_private.event_decisions d ON d.event_id=e.id WHERE e.outlet_id=$1 AND ((e.effective_at>=$2 AND e.effective_at<$3) OR e.id=ANY($4::uuid[])) ORDER BY e.id",[outlet.id,day.start,day.end,endpoints]);
  const hardware=await bounded<SourceHardware>(client,"SELECT h.*,u.login AS employee_code,u.name AS employee_name,COALESCE(d.disposition,h.ingestion_disposition) AS current_disposition,COALESCE(d.attendance_event_id,h.attendance_event_id) AS attendance_event_id FROM attendance_private.hw_events h LEFT JOIN attendance_private.users u ON u.id=h.suggested_employee_id LEFT JOIN LATERAL (SELECT disposition,attendance_event_id FROM attendance_private.hw_event_decisions WHERE hw_event_id=h.id ORDER BY created_at DESC,id DESC LIMIT 1) d ON true WHERE h.outlet_id=$1 AND ((COALESCE((h.observation->>'captured_at')::timestamptz,h.received_at)>=$2 AND COALESCE((h.observation->>'captured_at')::timestamptz,h.received_at)<$3) OR COALESCE(d.attendance_event_id,h.attendance_event_id)=ANY($4::uuid[])) ORDER BY h.id",[outlet.id,day.start,day.end,events.map(e=>e.id)]);
  const records=[makeRecord({record_type:'DAY',record_id:outlet.id+':'+day.date,status:'DAY_METADATA'})];
  for(const s of sessions) records.push(makeRecord({record_type:'SESSION',record_id:s.id,employee_id:s.employee_id,employee_code:s.employee_code,employee_name:s.employee_name,session_id:s.id,in_event_id:s.in_event_id,out_event_id:s.out_event_id,status:s.ends_at && s.review_status==='REVIEWED'?'ACCEPTED':'INCOMPLETE',review_status:s.review_status,starts_at_utc:iso(s.starts_at),ends_at_utc:iso(s.ends_at),local_start:localTimestamp(new Date(Math.max(s.starts_at.getTime(),day.start.getTime())),outlet.timezone),local_end:localTimestamp(new Date(Math.min((s.ends_at ?? day.end).getTime(),day.end.getTime())),outlet.timezone),overlap_seconds:overlap(s.starts_at,s.ends_at,day),projection_version:s.projection_version},['s:'+s.id,'e:'+s.in_event_id,...(s.out_event_id?['e:'+s.out_event_id]:[])]));
  for(const e of events) records.push(makeRecord({record_type:'EVENT',record_id:e.id,employee_id:e.employee_id,employee_code:e.employee_code,employee_name:e.employee_name,event_id:e.id,intent:e.intent,source:e.source,status:e.disposition,effective_at_utc:iso(e.effective_at),captured_at_utc:iso(e.captured_at),received_at_utc:iso(e.received_at)},['e:'+e.id]));
  for(const h of hardware) records.push(makeRecord({record_type:'HARDWARE',record_id:h.id,employee_id:h.suggested_employee_id,employee_code:h.employee_code,employee_name:h.employee_name,hardware_receipt_id:h.id,hardware_event_id:h.event_id,hardware_device_id:h.device_id,hardware_sequence:h.sequence,sensor_epoch:h.observation.sensor_epoch,sensor_slot:h.observation.slot,binding_revision:h.observation.binding_revision,capture_mode:h.observation.capture_mode,time_quality:h.observation.time_quality,event_id:h.attendance_event_id,intent:h.observation.intent,source:'HW',status:h.current_disposition==='REQUIRES_REVIEW'?'PENDING':h.current_disposition,captured_at_utc:h.observation.captured_at,received_at_utc:iso(h.received_at)},['h:'+h.id]));
  const hids=hardware.map(h=>h.id),eids=events.map(e=>e.id),sids=sessions.map(s=>s.id);
  const decisions=await bounded<{id:string;event_id:string;disposition:string;actor_id:string;reason:string;created_at:Date}>(client,'SELECT * FROM attendance_private.event_decisions WHERE event_id=ANY($1::uuid[]) ORDER BY id',[eids]);
  for(const d of decisions) records.push(makeRecord({record_type:'EVENT_DECISION',record_id:d.id,event_id:d.event_id,decision_id:d.id,status:d.disposition,actor_id:d.actor_id,reason:d.reason,decision_at_utc:iso(d.created_at)},['e:'+d.event_id]));
  const hd=await bounded<{id:string;hw_event_id:string;attendance_event_id:string|null;previous_decision_id:string|null;disposition:string;actor_id:string;reason:string;created_at:Date}>(client,'SELECT * FROM attendance_private.hw_event_decisions WHERE hw_event_id=ANY($1::uuid[]) ORDER BY id',[hids]);
  for(const d of hd) records.push(makeRecord({record_type:'HARDWARE_DECISION',record_id:d.id,hardware_receipt_id:d.hw_event_id,event_id:d.attendance_event_id,decision_id:d.id,previous_decision_id:d.previous_decision_id,status:d.disposition,actor_id:d.actor_id,reason:d.reason,decision_at_utc:iso(d.created_at)},['h:'+d.hw_event_id,...(d.attendance_event_id?['e:'+d.attendance_event_id]:[])]));
  const reviews=await bounded<{id:string;employee_id:string|null;hw_event_id:string|null;session_id:string|null;status:string;cause:string;created_at:Date}>(client,"SELECT * FROM attendance_private.review_items WHERE outlet_id=$1 AND (hw_event_id=ANY($2::uuid[]) OR session_id=ANY($3::uuid[]) OR session_id IN (SELECT (s->>'id')::uuid FROM attendance_private.correction_history c CROSS JOIN LATERAL jsonb_array_elements((c.before_projection->'sessions') || (c.after_projection->'sessions')) s WHERE s->>'outlet_id'=$1::text AND (s->>'starts_at')::timestamptz<$5 AND COALESCE((s->>'ends_at')::timestamptz,c.created_at)>$4)) ORDER BY id",[outlet.id,hids,sids,day.start,day.end]);
  for(const r of reviews) records.push(makeRecord({record_type:'REVIEW',record_id:r.id,employee_id:r.employee_id,hardware_receipt_id:r.hw_event_id,session_id:r.session_id,status:r.status,review_status:r.cause,decision_at_utc:iso(r.created_at)},[r.hw_event_id?'h:'+r.hw_event_id:'s:'+r.session_id]));
  const notes=await bounded<{id:string;review_id:string;actor_id:string;reason:string;created_at:Date}>(client,'SELECT * FROM attendance_private.review_notes WHERE review_id=ANY($1::uuid[]) ORDER BY id',[reviews.map(r=>r.id)]);
  for(const n of notes) {
    const r=reviews.find(r=>r.id===n.review_id)!;
    records.push(makeRecord({record_type:'REVIEW_NOTE',record_id:n.id,employee_id:r.employee_id,hardware_receipt_id:r.hw_event_id,session_id:r.session_id,actor_id:n.actor_id,reason:n.reason,decision_at_utc:iso(n.created_at)},[r.hw_event_id?'h:'+r.hw_event_id:'s:'+r.session_id]));
  }
  const corrections=await bounded<CorrectionRow>(client,"SELECT c.*,u.login AS employee_code,u.name AS employee_name FROM attendance_private.correction_history c JOIN attendance_private.users u ON u.id=c.employee_id WHERE EXISTS (SELECT 1 FROM jsonb_array_elements((c.before_projection->'events') || (c.after_projection->'events')) e WHERE e->>'outlet_id'=$1 AND (e->>'effective_at')::timestamptz>=$2 AND (e->>'effective_at')::timestamptz<$3) OR EXISTS (SELECT 1 FROM jsonb_array_elements((c.before_projection->'sessions') || (c.after_projection->'sessions')) s WHERE s->>'outlet_id'=$1 AND (s->>'starts_at')::timestamptz<$3 AND COALESCE((s->>'ends_at')::timestamptz,c.created_at)>$2) OR EXISTS (SELECT 1 FROM jsonb_array_elements(c.operations) op WHERE (op->>'target_id')::text=ANY($4::text[])) ORDER BY c.id",[outlet.id,day.start,day.end,[...hids,...eids]]);
  for(const c of corrections) for(const side of ['before_projection','after_projection'] as const) {
    const p=c[side],common={employee_id:c.employee_id,employee_code:c.employee_code,employee_name:c.employee_name,actor_id:c.actor_id,reason:c.reason,correction_id:c.id,correction_side:side,decision_at_utc:iso(c.created_at),projection_version:c.projection_version};
    for(const e of p.events) if(e.outlet_id===outlet.id && e.effective_at && ((new Date(e.effective_at)>=day.start && new Date(e.effective_at)<day.end) || eids.includes(e.id))) records.push(makeRecord({...common,record_type:'CORRECTION_EVENT',record_id:c.id+':'+side+':'+e.id,event_id:e.id,intent:e.intent,source:e.source,status:e.disposition,effective_at_utc:e.effective_at,captured_at_utc:e.captured_at,received_at_utc:e.received_at},['e:'+e.id]));
    for(const s of p.sessions) if(s.outlet_id===outlet.id && overlap(new Date(s.starts_at),s.ends_at?new Date(s.ends_at):c.created_at,day)>0) {
      const deps=p.events.filter(e=>e.outlet_id===s.outlet_id && (e.effective_at===s.starts_at || e.effective_at===s.ends_at)).map(e=>'e:'+e.id);
      const unchanged=sessions.some(current=>current.id===s.id && iso(current.starts_at)===s.starts_at && iso(current.ends_at)=== (s.ends_at ?? ''));
      records.push(makeRecord({...common,record_type:'CORRECTION_SESSION',record_id:c.id+':'+side+':'+s.id,session_id:s.id,status:!s.ends_at?'INCOMPLETE':side==='before_projection' && !unchanged?'VOIDED':'ACCEPTED',review_status:s.review_status,starts_at_utc:s.starts_at,ends_at_utc:s.ends_at,overlap_seconds:overlap(new Date(s.starts_at),s.ends_at?new Date(s.ends_at):c.created_at,day)},deps));
    }
  }
  for(const c of corrections)for(const op of c.operations) {
    const target=op.target_id,added=c.after_projection.events.find(e=>e.source==='ADMIN' && e.effective_at===op.effective_at && e.intent===op.intent);
    const dep=target?(op.kind==='VOID_EVENT'?'e:':'h:')+target:added?'e:'+added.id:null;
    if(!dep || ![...eids.map(id=>'e:'+id),...hids.map(id=>'h:'+id)].includes(dep))continue;
    records.push(makeRecord({record_type:'CORRECTION_OPERATION',record_id:c.id+':operation:'+sha256(JSON.stringify(op)),employee_id:c.employee_id,employee_code:c.employee_code,employee_name:c.employee_name,correction_id:c.id,actor_id:c.actor_id,reason:c.reason,decision_at_utc:iso(c.created_at),projection_version:c.projection_version,status:op.kind,intent:op.intent,effective_at_utc:op.effective_at,event_id:dep.startsWith('e:')?dep.slice(2):'',hardware_receipt_id:dep.startsWith('h:')?dep.slice(2):''},[dep]));
  }
  return records;
}
