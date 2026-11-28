import type { PoolClient } from 'pg';
import type { DeletionCounts } from '@markora/contracts';
import { ArchiveError } from './dropbox.js';
import { localDate,type ArchiveOutlet,type CorrectionRow } from './csv.js';
import { manifestSelect,type ManifestRow } from './service.js';

type Event = {id:string;employee_id:string;outlet_id:string;intent:string;effective_at:Date;hw_device_id:string|null;hw_event_id:string|null};
type Session = {id:string;employee_id:string;outlet_id:string;in_event_id:string;out_event_id:string|null;starts_at:Date;ends_at:Date|null;review_status:string};
type Hardware = {id:string;device_id:string;event_id:string;sequence:string;outlet_id:string;suggested_employee_id:string|null;attendance_event_id:string|null;payload_hash:string;ingestion_ack:unknown;current_disposition:string;observation:{captured_at:string|null;supersedes_event_id?:string};received_at:Date};
type HardwareDecision = {id:string;hw_event_id:string;attendance_event_id:string|null};
type EventDecision = {id:string;event_id:string};
type Review = {id:string;outlet_id:string;employee_id:string|null;hw_event_id:string|null;session_id:string|null;status:string;created_at:Date};
type Note = {id:string;review_id:string};
type Outbox = {id:string;aggregate_id:string;processed_at:Date|null};
type State = {employee_id:string;open_session_id:string|null;last_accepted_at:Date|null};
type Hold = {employee_id:string;expires_at:Date;resolved_at:Date|null};
export type RetentionData = {
  events:Event[];sessions:Session[];hardware:Hardware[];hardwareDecisions:HardwareDecision[];
  eventDecisions:EventDecision[];reviews:Review[];notes:Note[];outbox:Outbox[];states:State[];
  holds:Hold[];corrections:CorrectionRow[];outlets:ArchiveOutlet[];manifests:ManifestRow[];now:Date;unknownDependency:boolean
};
async function rows<T extends Record<string,unknown>>(client:PoolClient,sql:string):Promise<T[]> {
  const result=(await client.query<T>(sql+' LIMIT 50001')).rows;
  if(result.length>50000) throw new ArchiveError('RETENTION_PLAN_TOO_LARGE');
  return result;
}
export async function loadRetentionData(client:PoolClient):Promise<RetentionData> {
  const events=await rows<Event>(client,'SELECT * FROM attendance_private.attendance_events ORDER BY id');
  const sessions=await rows<Session>(client,'SELECT * FROM attendance_private.attendance_sessions ORDER BY id');
  const hardware=await rows<Hardware>(client,'SELECT h.*,COALESCE(d.disposition,h.ingestion_disposition) AS current_disposition FROM attendance_private.hw_events h LEFT JOIN LATERAL (SELECT disposition FROM attendance_private.hw_event_decisions WHERE hw_event_id=h.id ORDER BY created_at DESC,id DESC LIMIT 1) d ON true ORDER BY h.id');
  const hardwareDecisions=await rows<HardwareDecision>(client,'SELECT * FROM attendance_private.hw_event_decisions ORDER BY id');
  const eventDecisions=await rows<EventDecision>(client,'SELECT * FROM attendance_private.event_decisions ORDER BY id');
  const reviews=await rows<Review>(client,'SELECT * FROM attendance_private.review_items ORDER BY id');
  const notes=await rows<Note>(client,'SELECT * FROM attendance_private.review_notes ORDER BY id');
  const outbox=await rows<Outbox>(client,'SELECT * FROM attendance_private.attendance_outbox ORDER BY id');
  const states=await rows<State>(client,'SELECT employee_id,open_session_id,last_accepted_at FROM attendance_private.attendance_state ORDER BY employee_id');
  const holds=await rows<Hold>(client,'SELECT employee_id,expires_at,resolved_at FROM attendance_private.correction_holds WHERE resolved_at IS NULL ORDER BY employee_id');
  const corrections=await rows<CorrectionRow>(client,'SELECT c.*,u.login AS employee_code,u.name AS employee_name FROM attendance_private.correction_history c JOIN attendance_private.users u ON u.id=c.employee_id ORDER BY c.id');
  const outlets=await rows<ArchiveOutlet>(client,'SELECT id,code,name,timezone FROM attendance_private.outlets ORDER BY id');
  const manifests=await rows<ManifestRow>(client,manifestSelect+'ORDER BY m.id');
  const now=(await client.query<{now:Date}>('SELECT clock_timestamp() AS now')).rows[0]!.now;
  // Fail closed when the inspected FK model changes. Actual FKs also enforce
  // rollback if a new dependency appears after planning.
  const dependencies=(await client.query<{dependent:string;target:string;definition:string}>("SELECT conrelid::regclass::text AS dependent,confrelid::regclass::text AS target,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE contype='f' AND confrelid IN ('attendance_private.attendance_events'::regclass,'attendance_private.attendance_sessions'::regclass,'attendance_private.hw_events'::regclass,'attendance_private.hw_event_decisions'::regclass,'attendance_private.review_items'::regclass)")).rows;
  const expected=new Set([
    'attendance_events|hw_events|FOREIGN KEY (hw_device_id, hw_event_id)',
    'attendance_sessions|attendance_events|FOREIGN KEY (in_event_id, employee_id, outlet_id)',
    'attendance_sessions|attendance_events|FOREIGN KEY (out_event_id, employee_id, outlet_id)',
    'attendance_state|attendance_sessions|FOREIGN KEY (open_session_id, employee_id)',
    'event_decisions|attendance_events|FOREIGN KEY (event_id)',
    'hw_event_decisions|attendance_events|FOREIGN KEY (attendance_event_id)',
    'hw_event_decisions|hw_events|FOREIGN KEY (hw_event_id)',
    'hw_event_decisions|hw_event_decisions|FOREIGN KEY (previous_decision_id)',
    'hw_events|attendance_events|FOREIGN KEY (attendance_event_id)',
    'review_items|hw_events|FOREIGN KEY (hw_event_id)',
    'review_notes|review_items|FOREIGN KEY (review_id)'
  ]);
  const actual=dependencies.map(d=>[d.dependent.replace('attendance_private.',''),d.target.replace('attendance_private.',''),d.definition.split(' REFERENCES ')[0]].join('|'));
  return {events,sessions,hardware,hardwareDecisions,eventDecisions,reviews,notes,outbox,states,holds,corrections,outlets,manifests,now,unknownDependency:actual.length!==expected.size || actual.some(d=>!expected.has(d))};
}
export const TABLES=['attendance_sessions','attendance_events','hw_events','hw_event_decisions','event_decisions','review_items','review_notes','attendance_outbox','correction_history'] as const;
export function emptyCounts():DeletionCounts {return Object.fromEntries(TABLES.map(t=>[t,0])) as DeletionCounts;}
export function totalCounts(counts:DeletionCounts) {return Object.values(counts).reduce((a,b)=>a+b,0);}
export function dayKey(outlet:string,date:string) {return outlet+'/'+date;}
export function splitDayKey(key:string) {const i=key.indexOf('/');return {outlet_id:key.slice(0,i),date:key.slice(i+1)};}
function dates(start:Date,end:Date,timezone:string) {
  const from=localDate(start,timezone),to=localDate(end,timezone),result:string[]=[];
  for(let date=from;date<=to;) {
    result.push(date);
    if(result.length>10000) throw new ArchiveError('RETENTION_INTERVAL_TOO_LARGE');
    date=new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  }
  return result;
}
export type RetentionGroup = {nodes:Set<string>;ids:Record<Exclude<typeof TABLES[number],'correction_history'>,Set<string>>;dates:Set<string>;employees:Set<string>;reasons:Set<string>};
export function retentionGroups(data:RetentionData):RetentionGroup[] {
  const parent=new Map<string,string>();
  const root=(id:string):string=>{const p=parent.get(id);if(!p){parent.set(id,id);return id;}if(p===id)return id;const r=root(p);parent.set(id,r);return r;};
  const union=(a:string,b:string)=>{const x=root(a),y=root(b);if(x!==y)parent.set(y,x);};
  const hardwareIds=new Map(data.hardware.map(h=>[h.device_id+':'+h.event_id,h.id]));
  for(const e of data.events) {root('e:'+e.id);const h=hardwareIds.get(e.hw_device_id+':'+e.hw_event_id);if(h)union('e:'+e.id,'h:'+h);}
  for(const s of data.sessions) {union('s:'+s.id,'e:'+s.in_event_id);if(s.out_event_id)union('s:'+s.id,'e:'+s.out_event_id);}
  for(const h of data.hardware) {
    root('h:'+h.id);if(h.attendance_event_id)union('h:'+h.id,'e:'+h.attendance_event_id);
    const previous=h.observation.supersedes_event_id?hardwareIds.get(h.device_id+':'+h.observation.supersedes_event_id):undefined;
    if(previous)union('h:'+h.id,'h:'+previous);
  }
  for(const d of data.hardwareDecisions) if(d.attendance_event_id)union('h:'+d.hw_event_id,'e:'+d.attendance_event_id);
  const actualEvents=new Set(data.events.map(e=>e.id));
  for(const c of data.corrections) for(const p of [c.before_projection,c.after_projection]) for(const s of p.sessions) {
    const endpoints=p.events.filter(e=>actualEvents.has(e.id) && e.outlet_id===s.outlet_id && (e.effective_at===s.starts_at || e.effective_at===s.ends_at));
    for(const e of endpoints)union('s:'+s.id,'e:'+e.id);
  }
  for(const r of data.reviews)root(r.hw_event_id?'h:'+r.hw_event_id:'s:'+r.session_id);
  const groups=new Map<string,RetentionGroup>();
  const group=(node:string)=>{
    const key=root(node);let g=groups.get(key);
    if(!g){g={nodes:new Set(),ids:Object.fromEntries(TABLES.filter(t=>t!=='correction_history').map(t=>[t,new Set<string>()])) as RetentionGroup['ids'],dates:new Set(),employees:new Set(),reasons:new Set()};groups.set(key,g);}
    return g;
  };
  for(const node of parent.keys())group(node).nodes.add(node);
  const outlets=new Map(data.outlets.map(o=>[o.id,o]));
  const point=(g:RetentionGroup,outlet:string,at:Date)=>g.dates.add(dayKey(outlet,localDate(at,outlets.get(outlet)!.timezone)));
  const interval=(g:RetentionGroup,outlet:string,start:Date,end:Date)=>dates(start,new Date(Math.max(start.getTime(),end.getTime()-1)),outlets.get(outlet)!.timezone).forEach(d=>g.dates.add(dayKey(outlet,d)));
  for(const e of data.events){const g=group('e:'+e.id);g.ids.attendance_events.add(e.id);g.employees.add(e.employee_id);point(g,e.outlet_id,e.effective_at);}
  for(const s of data.sessions){const g=group('s:'+s.id);g.ids.attendance_sessions.add(s.id);g.employees.add(s.employee_id);interval(g,s.outlet_id,s.starts_at,s.ends_at ?? data.now);if(!s.ends_at)g.reasons.add('OPEN_SESSION');else if(s.review_status!=='REVIEWED')g.reasons.add('INCOMPLETE_SESSION');}
  const unresolved=new Set(data.reviews.filter(r=>r.status==='OPEN' && r.employee_id).map(r=>r.employee_id!));
  for(const h of data.hardware){const g=group('h:'+h.id);g.ids.hw_events.add(h.id);if(h.suggested_employee_id)g.employees.add(h.suggested_employee_id);point(g,h.outlet_id,h.observation.captured_at?new Date(h.observation.captured_at):h.received_at);if(h.current_disposition==='REQUIRES_REVIEW'){g.reasons.add('UNRESOLVED_REVIEW');if(h.suggested_employee_id)unresolved.add(h.suggested_employee_id);}}
  for(const d of data.hardwareDecisions)group('h:'+d.hw_event_id).ids.hw_event_decisions.add(d.id);
  for(const d of data.eventDecisions)group('e:'+d.event_id).ids.event_decisions.add(d.id);
  for(const r of data.reviews){const g=group(r.hw_event_id?'h:'+r.hw_event_id:'s:'+r.session_id);g.ids.review_items.add(r.id);if(r.employee_id)g.employees.add(r.employee_id);if(r.status==='OPEN')g.reasons.add('UNRESOLVED_REVIEW');if(!g.dates.size){point(g,r.outlet_id,r.created_at);g.reasons.add('ORPHAN_REVIEW_DEPENDENCY');}}
  for(const n of data.notes){const r=data.reviews.find(r=>r.id===n.review_id)!;group(r.hw_event_id?'h:'+r.hw_event_id:'s:'+r.session_id).ids.review_notes.add(n.id);}
  for(const o of data.outbox){const node=actualEvents.has(o.aggregate_id)?'e:'+o.aggregate_id:data.hardware.some(h=>h.id===o.aggregate_id)?'h:'+o.aggregate_id:null;if(node){const g=group(node);g.ids.attendance_outbox.add(o.id);if(!o.processed_at)g.reasons.add('UNPROCESSED_OUTBOX');}}
  for(const c of data.corrections)for(const p of [c.before_projection,c.after_projection])for(const s of p.sessions)if(parent.has('s:'+s.id)){const g=group('s:'+s.id);g.employees.add(c.employee_id);interval(g,s.outlet_id,new Date(s.starts_at),s.ends_at?new Date(s.ends_at):c.created_at);}
  const pending=new Set(data.holds.filter(h=>!h.resolved_at && h.expires_at>data.now).map(h=>h.employee_id));
  for(const g of groups.values()) {
    if(data.unknownDependency)g.reasons.add('UNKNOWN_DATABASE_DEPENDENCY');
    if([...g.employees].some(e=>unresolved.has(e)))g.reasons.add('UNRESOLVED_REVIEW');
    if([...g.employees].some(e=>pending.has(e)))g.reasons.add('UNRESOLVED_CORRECTION');
    if(data.states.some(s=>s.open_session_id && g.nodes.has('s:'+s.open_session_id) || s.last_accepted_at && data.events.some(e=>e.employee_id===s.employee_id && e.effective_at.getTime()===s.last_accepted_at!.getTime() && g.ids.attendance_events.has(e.id))))g.reasons.add('CURRENT_STATE_REFERENCE');
  }
  return [...groups.values()].filter(g=>g.dates.size>0);
}
export type RetentionPlan = {groups:RetentionGroup[];ids:RetentionGroup['ids'];nodes:Set<string>;corrections:{row:CorrectionRow;operations:CorrectionRow['operations'];before:CorrectionRow['before_projection'];after:CorrectionRow['after_projection']}[];counts:DeletionCounts};
export function combinePlan(data:RetentionData,groups:RetentionGroup[]):RetentionPlan {
  const ids=Object.fromEntries(TABLES.filter(t=>t!=='correction_history').map(t=>[t,new Set<string>()])) as RetentionGroup['ids'],nodes=new Set<string>();
  for(const g of groups){for(const t of TABLES)if(t!=='correction_history')for(const id of g.ids[t])ids[t].add(id);for(const n of g.nodes)nodes.add(n);}
  const corrections:RetentionPlan['corrections']=[];
  for(const row of data.corrections) {
    const scrub=(p:CorrectionRow['before_projection'])=>({...p,events:p.events.filter(e=>!ids.attendance_events.has(e.id)),sessions:p.sessions.filter(s=>!nodes.has('s:'+s.id))});
    const before=scrub(row.before_projection),after=scrub(row.after_projection);
    const operations=row.operations.filter(op=>op.target_id?!nodes.has((op.kind==='VOID_EVENT'?'e:':'h:')+op.target_id):!data.events.some(e=>ids.attendance_events.has(e.id) && e.employee_id===row.employee_id && op.effective_at && e.effective_at.getTime()===new Date(op.effective_at).getTime() && e.intent===op.intent));
    if(JSON.stringify(before)!==JSON.stringify(row.before_projection) || JSON.stringify(after)!==JSON.stringify(row.after_projection) || operations.length!==row.operations.length)corrections.push({row,operations,before,after});
  }
  const counts=emptyCounts();for(const t of TABLES)counts[t]=t==='correction_history'?corrections.length:ids[t].size;
  return {groups,ids,nodes,corrections,counts};
}
export async function executeDeletion(client:PoolClient,data:RetentionData,plan:RetentionPlan) {
  const array=(table:keyof RetentionGroup['ids'])=>[...plan.ids[table]];
  for(const s of data.sessions.filter(s=>plan.ids.attendance_sessions.has(s.id)))await client.query('INSERT INTO attendance_private.purged_session_guards(id,employee_id,outlet_id,starts_at,ends_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING',[s.id,s.employee_id,s.outlet_id,s.starts_at,s.ends_at]);
  await client.query('INSERT INTO attendance_private.attendance_event_tombstones(id,employee_id,outlet_id) SELECT id,employee_id,outlet_id FROM attendance_private.attendance_events WHERE id=ANY($1::uuid[]) ON CONFLICT(id) DO NOTHING',[array('attendance_events')]);
  for(const h of data.hardware.filter(h=>plan.ids.hw_events.has(h.id))) {
    const latest=(await client.query<{attendance_event_id:string|null}>('SELECT attendance_event_id FROM attendance_private.hw_event_decisions WHERE hw_event_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[h.id])).rows[0];
    await client.query('INSERT INTO attendance_private.hw_event_tombstones(id,device_id,event_id,sequence,payload_hash,ingestion_ack,current_disposition,attendance_event_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING',[h.id,h.device_id,h.event_id,h.sequence,h.payload_hash,JSON.stringify(h.ingestion_ack),h.current_disposition,latest?.attendance_event_id ?? h.attendance_event_id]);
  }
  for(const c of plan.corrections)await client.query('UPDATE attendance_private.correction_history SET operations=$2,before_projection=$3,after_projection=$4,detail_purged_at=clock_timestamp() WHERE id=$1',[c.row.id,JSON.stringify(c.operations),JSON.stringify(c.before),JSON.stringify(c.after)]);
  const deleted=emptyCounts();deleted.correction_history=plan.corrections.length;
  // Self-referencing decision chains are removed together in one statement.
  // The event->hardware FK is INITIALLY DEFERRED; hardware->event is immediate.
  for(const table of ['review_notes','review_items','hw_event_decisions','event_decisions','attendance_sessions','attendance_outbox','hw_events','attendance_events'] as const) {
    deleted[table]=(await client.query(`DELETE FROM attendance_private.${table} WHERE id=ANY($1::uuid[])`,[array(table)])).rowCount ?? 0;
    if(deleted[table]!==plan.counts[table])throw new ArchiveError('RETENTION_SOURCE_CHANGED');
  }
  return deleted;
}
