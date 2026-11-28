import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { Database, DatabaseUnavailableError } from '../../apps/api/src/db/database.js';
import { p03Fixture, type P03Fixture } from './p03-fixture.js';
import { TEST_REASON, type BrowserSession } from './p02-fixture.js';
import type { CorrectionOperation } from '@markora/contracts';
let t:P03Fixture,admin:BrowserSession;
beforeAll(async()=>{t=await p03Fixture();});
beforeEach(async()=>{await t.setup();admin=(await t.f.superAdmin()).session;await t.f.migrator.query("UPDATE attendance_private.outlet_memberships SET valid_from='2026-01-01T00:00:00Z' WHERE user_id=$1",[t.employee.id]);await t.f.migrator.query('TRUNCATE attendance_private.job_leases,attendance_private.job_runs');});
afterAll(async()=>{await t.f.close();});
const base=()=>'/admin/employees/'+t.employee.id+'/corrections/';
async function preview(operations:CorrectionOperation[],version=0) {const input={operations,projection_version:version,reason:TEST_REASON};return {input,result:(await t.f.call('post',base()+'preview',admin,input).expect(200)).body.data};}
async function correct(operations:CorrectionOperation[],version=0,ack=true) {const p=await preview(operations,version);const body={...p.input,preview_token:p.result.preview_token,idempotency_key:randomUUID(),acknowledge_current_state_change:ack};return {preview:p.result,body,result:(await t.f.call('post',base()+'commit',admin,body).expect(200)).body.data};}
const add=(intent:'IN'|'OUT',effective_at:string):CorrectionOperation=>({kind:'ADD',intent,effective_at});
async function retained() {return (await t.f.migrator.query('SELECT state,version,projection_version,open_session_id FROM attendance_private.attendance_state WHERE employee_id=$1',[t.employee.id])).rows[0];}
async function day(date:string) {return (await t.f.call('get','/admin/reports/day?outlet_id='+t.outletId+'&date='+date,admin).expect(200)).body.data;}
describe('combined P05/P06 real PostgreSQL review and corrections',()=>{
  it('accepts delayed IN/OUT through preview and preserves every original capture and receipt',async()=>{
    const first={...t.hwEvent('OFFLINE',1),captured_at:'2026-11-17T18:00:00Z'},second={...t.hwEvent('OFFLINE',2),intent:'OUT',captured_at:'2026-11-17T20:00:00Z'};
    const ingested=(await t.hardware('post','/hardware/events',{events:[first,second]}).expect(200)).body.data;
    const originals=(await t.f.migrator.query('SELECT * FROM attendance_private.hw_events ORDER BY sequence')).rows;
    expect((await retained()).state).toBe('OUT');
    const result=await correct(originals.map((h,i)=>({kind:'ACCEPT_HW',target_id:h.id,effective_at:i===0?first.captured_at:second.captured_at})),0,false);
    expect(result.preview.before.events).toHaveLength(0);expect(result.preview.after.sessions).toHaveLength(1);expect(result.result.state.state_version).toBe(0);
    expect((await t.f.migrator.query('SELECT * FROM attendance_private.hw_events ORDER BY sequence')).rows).toEqual(originals);
    const status=(await t.hardware('get','/hardware/events/'+first.event_id).expect(200)).body.data;
    expect(status.ingestion).toEqual(ingested.acks[0]);expect(status.current_disposition).toBe('ACCEPTED');
    const review=(await t.f.call('get','/admin/reviews?outlet_id='+t.outletId+'&status=RESOLVED',admin).expect(200)).body.data.items[0];
    const detail=(await t.f.call('get','/admin/reviews/'+review.id,admin).expect(200)).body.data;
    expect(detail.hardware_event).toEqual(originals.find(h=>h.id===review.event_id).observation);expect(detail.decisions).toHaveLength(1);expect(detail.canonical_payload).toBe(originals.find(h=>h.id===review.event_id).canonical_payload);
    expect((await day('2026-11-17')).metrics.accepted_seconds).toBe(1800);expect((await day('2026-11-18')).metrics.accepted_seconds).toBe(5400);
    // P03 live punching still works when historical correction left state version unchanged.
    await t.sendPunch(await t.punch('IN',0)).expect(201);
  });
  it('rejects delayed evidence append-only and never mutates live state',async()=>{
    await t.hardware('post','/hardware/events',{events:[t.hwEvent()]}).expect(200);
    const h=(await t.f.migrator.query('SELECT * FROM attendance_private.hw_events')).rows[0],before=await retained();
    const decision=await t.f.call('post','/admin/hardware-events/'+h.id+'/reject',admin,{reason:TEST_REASON}).expect(200);
    expect(decision.body.data.disposition).toBe('REJECTED');expect(await retained()).toEqual(before);
    expect((await t.f.migrator.query('SELECT * FROM attendance_private.hw_events')).rows[0]).toEqual(h);
    await t.f.call('post','/admin/hardware-events/'+h.id+'/reject',admin,{reason:TEST_REASON}).expect(409);
  });
  it('voids accepted hardware with synchronized hardware and attendance decisions',async()=>{
    const h={...t.hwEvent(),captured_at:'2026-11-18T04:00:00Z'};await t.hardware('post','/hardware/events',{events:[h]}).expect(200);
    const row=(await t.f.migrator.query('SELECT id FROM attendance_private.hw_events')).rows[0];
    const accepted=await correct([{kind:'ACCEPT_HW',target_id:row.id,effective_at:h.captured_at}]);
    const id=accepted.preview.after.events[0].id;
    await correct([{kind:'VOID_EVENT',target_id:id}],1);
    const status=(await t.hardware('get','/hardware/events/'+h.event_id).expect(200)).body.data;expect(status.current_disposition).toBe('VOIDED');
    const decisions=(await t.f.migrator.query('SELECT id,previous_decision_id,disposition FROM attendance_private.hw_event_decisions ORDER BY created_at,id')).rows;
    expect(decisions.map(d=>d.disposition)).toEqual(['ACCEPTED','VOIDED']);expect(decisions[1].previous_decision_id).toBe(decisions[0].id);
    expect((await retained()).state).toBe('OUT');
    const state=(await t.f.call('get','/me/state',t.employee.session).expect(200)).body.data;expect(state.last_event).toBeNull();
    const log=(await t.f.call('get','/me/attendance?month=2026-11',t.employee.session).expect(200)).body.data;expect(log.items[0].disposition).toBe('VOIDED');
  });
  it('requires acknowledgment, preserves preview reason and recovers exact commit receipt',async()=>{
    const p=await preview([add('IN','2026-11-18T04:00:00Z')]);expect(p.result.changes_current_state).toBe(true);expect(p.result.reason).toBe(TEST_REASON);
    const body={...p.input,preview_token:p.result.preview_token,idempotency_key:randomUUID(),acknowledge_current_state_change:false};
    const denied=await t.f.call('post',base()+'commit',admin,body).expect(409);expect(denied.body.error.code).toBe('TIMELINE_INVALID');expect((await retained()).projection_version).toBe('0');
    body.acknowledge_current_state_change=true;
    const a=await t.f.call('post',base()+'commit',admin,body).expect(200),b=await t.f.call('post',base()+'commit',admin,body).expect(200);expect(b.body.data).toEqual(a.body.data);
    await t.f.call('post',base()+'commit',admin,{...body,reason:'A different intended correction'}).expect(409);
    expect((await retained()).state).toBe('IN');expect((await retained()).version).toBe('1');
  });
  it('rejects stale and concurrent corrections across independent API/database instances',async()=>{
    const one=await preview([add('IN','2026-11-18T04:00:00Z')]),two=await preview([add('IN','2026-11-18T05:00:00Z')]);
    const secondDb=new Database(t.f.config,t.f.logger),secondApp=createApp(t.f.config,secondDb,t.f.logger);
    try {
      const body=(p:typeof one)=>({...p.input,preview_token:p.result.preview_token,idempotency_key:randomUUID(),acknowledge_current_state_change:true});
      const calls=await Promise.all([t.f.call('post',base()+'commit',admin,body(one)),import('supertest').then(({default:request})=>request(secondApp).post('/api/v1'+base()+'commit').set('Authorization','Bearer '+admin.access).set('Origin','http://localhost:5173').set('X-CSRF-Token',admin.csrf).send(body(two)))]);
      expect(calls.map(r=>r.status).sort()).toEqual([200,409]);expect(calls.find(r=>r.status===409)!.body.error.code).toBe('PROJECTION_CONFLICT');
      expect((await t.f.migrator.query('SELECT count(*) FROM attendance_private.attendance_events')).rows[0].count).toBe('1');
      const stale=await t.f.call('post',base()+'preview',admin,one.input).expect(409);expect(stale.body.error.details.projection_version).toBe(1);
    } finally {await secondDb.close();}
  });
  it('rejects invalid alternation, equal times, future time, wrong membership and missing reason without partial state',async()=>{
    const invalid=[[add('OUT','2026-11-18T04:00:00Z')],[add('IN','2026-11-18T04:00:00Z'),add('IN','2026-11-18T05:00:00Z')],[add('IN','2026-11-18T04:00:00Z'),add('OUT','2026-11-18T04:00:00Z')],[add('IN','2099-01-01T00:00:00Z')],[add('IN','2025-12-31T00:00:00Z')]];
    for(const operations of invalid)await t.f.call('post',base()+'preview',admin,{operations,projection_version:0,reason:TEST_REASON}).expect(409);
    await t.f.call('post',base()+'preview',admin,{operations:invalid[0],projection_version:0}).expect(400);
    expect((await retained()).state).toBe('OUT');expect((await t.f.migrator.query('SELECT count(*) FROM attendance_private.attendance_events')).rows[0].count).toBe('0');
  });
  it('rolls back events, sessions, decisions, state and receipts on a failure after rebuilding',async()=>{
    const p=await preview([add('IN','2026-11-18T04:00:00Z')]);
    await t.f.migrator.query("ALTER TABLE attendance_private.correction_history ADD CONSTRAINT simulated_failure CHECK (reason <> 'Disposable PostgreSQL security acceptance')");
    try {await t.f.call('post',base()+'commit',admin,{...p.input,preview_token:p.result.preview_token,idempotency_key:randomUUID(),acknowledge_current_state_change:true}).expect(409);}finally{await t.f.migrator.query('ALTER TABLE attendance_private.correction_history DROP CONSTRAINT simulated_failure');}
    expect((await retained()).projection_version).toBe('0');
    for(const table of ['attendance_events','attendance_sessions','correction_receipts','correction_history'])expect((await t.f.migrator.query('SELECT count(*) FROM attendance_private.'+table)).rows[0].count).toBe('0');
  });
  it('flags a missing OUT exactly once; repeat jobs and resolved warnings never close it',async()=>{
    await correct([add('IN',new Date(Date.now()-20*3600000).toISOString())]);
    const before=await retained(),run=randomUUID();
    const first=await t.f.call('post','/jobs/scan-stale-sessions',admin,{run_id:run}).expect(200);expect(first.body.data.processed_count).toBe(1);
    expect((await t.f.call('post','/jobs/scan-stale-sessions',admin,{run_id:run}).expect(200)).body.data).toEqual(first.body.data);
    expect((await t.f.call('post','/jobs/scan-stale-sessions',admin,{run_id:randomUUID()}).expect(200)).body.data.processed_count).toBe(0);
    const r=(await t.f.call('get','/admin/reviews?outlet_id='+t.outletId,admin).expect(200)).body.data.items[0];
    await t.f.call('post','/admin/reviews/'+r.id+'/resolve',admin,{reason:TEST_REASON}).expect(200);
    expect(await retained()).toEqual(before);const s=(await t.f.migrator.query('SELECT ends_at,review_status FROM attendance_private.attendance_sessions')).rows[0];expect(s).toEqual({ends_at:null,review_status:'FLAGGED'});
    expect((await day(new Date().toISOString().slice(0,10))).metrics.incomplete_session_count).toBe(1);
    const closed=await correct([add('OUT',new Date(Date.now()-3600000).toISOString())],1);
    const out=closed.preview.after.events.find((e:{intent:string})=>e.intent==='OUT');
    await correct([{kind:'VOID_EVENT',target_id:out.id}],2);
    expect((await t.f.call('post','/jobs/scan-stale-sessions',admin,{run_id:randomUUID()}).expect(200)).body.data.processed_count).toBe(1);
    expect((await t.f.migrator.query('SELECT status FROM attendance_private.review_items WHERE id=$1',[r.id])).rows[0].status).toBe('OPEN');
  });
  it('uses protected job credentials, refuses overlap, and reports measured operations honestly',async()=>{
    await t.f.call('post','/jobs/scan-stale-sessions',undefined,{run_id:randomUUID()}).expect(401);
    const app=createApp({...t.f.config,jobToken:'q'.repeat(43)},t.f.db,t.f.logger),request=(await import('supertest')).default;
    await request(app).post('/api/v1/jobs/scan-stale-sessions').set('Authorization','Job '+'q'.repeat(43)).send({run_id:randomUUID()}).expect(200);
    await request(app).post('/api/v1/jobs/scan-stale-sessions').set('Authorization','Job '+'x'.repeat(43)).send({run_id:randomUUID()}).expect(401);
    await t.f.migrator.query('BEGIN');await t.f.migrator.query("SELECT pg_advisory_xact_lock(hashtextextended('markora:scan-stale-sessions',0))");
    try{expect((await t.f.call('post','/jobs/scan-stale-sessions',admin,{run_id:randomUUID()}).expect(409)).body.error.code).toBe('JOB_ALREADY_RUNNING');}finally{await t.f.migrator.query('ROLLBACK');}
    const response = await t.f.call('get', '/super/system-status', admin);
    const failure = t.f.log.join('').split('\n').filter(line => line.includes('"msg":"system_status_failed"'));
    expect(response.status, 'Safe status diagnostics: ' + failure.join(' ')).toBe(200);
    const status=response.body.data;expect(status.db_used_bytes).toBeGreaterThan(0);expect(status.storage_used_bytes).toBeNull();expect(status.last_verified_backup_at).toBeNull();expect(status.latest_stale_scan.status).toBe('COMPLETED');
  });
  it('returns a retryable availability error when system readiness fails', async () => {
    const ready = vi.spyOn(t.f.db, 'checkReady').mockRejectedValueOnce(new DatabaseUnavailableError());
    try {
      const response = await t.f.call('get', '/super/system-status', admin);
      expect(response.status).toBe(503);
      expect(response.body.error).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE', retryable: true, details: {} });
      const diagnostic = t.f.log.join('').split('\n').map(line => line && JSON.parse(line)).find(entry => entry?.msg === 'system_status_failed');
      expect(diagnostic).toMatchObject({ stage: 'readiness', request_id: response.body.request_id, err: { type: 'DatabaseUnavailableError' } });
      expect(Object.keys(diagnostic.err)).toEqual(['type']);
    } finally { ready.mockRestore(); }
  });
  it('denies direct employee, cross-outlet personal detail, correction and export calls while allowing aggregate reads',async()=>{
    const other=await t.f.outlet(admin),outletAdmin=(await t.f.outletAdmin(admin,other)).session;
    for(const path of ['/admin/employees/'+t.employee.id+'/timeline','/admin/reviews?outlet_id='+t.outletId,'/admin/reports/day?outlet_id='+t.outletId+'&date=2026-11-18','/admin/export?outlet_id='+t.outletId+'&from_date=2026-11-18&to_date=2026-11-18','/admin/archives?outlet_id='+t.outletId])await t.f.call('get',path,outletAdmin).expect(404);
    await t.f.call('post',base()+'preview',outletAdmin,{operations:[add('IN','2026-11-18T04:00:00Z')],projection_version:0,reason:TEST_REASON}).expect(404);
    await t.f.call('get','/super/system-status',outletAdmin).expect(403);await t.f.call('get','/admin/employees/'+t.employee.id+'/timeline',t.employee.session).expect(403);
    const aggregate=await t.f.call('get','/admin/reports/summary?outlet_id='+t.outletId+'&from_date=2026-11-18&to_date=2026-11-18',outletAdmin).expect(200);expect(JSON.stringify(aggregate.body)).not.toContain(t.employee.login);
    const p=await preview([add('IN','2026-11-18T04:00:00Z')]);await t.f.call('post',base()+'commit',admin,{...p.input,preview_token:p.result.preview_token,idempotency_key:randomUUID(),acknowledge_current_state_change:true}).unset('X-CSRF-Token').expect(403);
  });
  it('keeps runtime observations, audit and all decision/history tables append-only',async()=>{
    for(const table of ['attendance_events','hw_events','hw_event_decisions','event_decisions','correction_history','review_notes','correction_receipts','audit_log'])for(const verb of ['UPDATE','DELETE'])await expect(t.f.db.withClient(c=>c.query(verb==='UPDATE'?'UPDATE attendance_private.'+table+' SET '+(table==='audit_log'?'action':table==='correction_receipts'?'actor_id':'id')+'='+ (table==='audit_log'?"'tampered'":table==='correction_receipts'?'actor_id':'id'):'DELETE FROM attendance_private.'+table))).rejects.toMatchObject({code:'42501'});
  });
});
describe('real PostgreSQL local reports and CSV',()=>{
  it('splits at local midnight and month boundary without conflating categories',async()=>{
    const r=await correct([add('IN','2026-10-31T18:00:00Z'),add('OUT','2026-10-31T20:00:00Z')],0,false);
    expect((await day('2026-10-31')).metrics.accepted_seconds).toBe(1800);expect((await day('2026-11-01')).metrics.accepted_seconds).toBe(5400);
    const history=(await t.f.call('get','/admin/employees/'+t.employee.id+'/attendance?month=2026-11',admin).expect(200)).body.data;expect(history.sessions).toHaveLength(1);
    await correct(r.preview.after.events.map((e:{id:string})=>({kind:'VOID_EVENT',target_id:e.id})),1,false);
    const metrics=(await day('2026-11-01')).metrics;expect(metrics.accepted_seconds).toBe(0);expect(metrics.voided_seconds).toBe(5400);expect(metrics.pending_seconds).toBe(0);
  });
  it('uses IANA DST boundaries: 25-hour fall day and 23-hour spring day',async()=>{
    await t.f.call('patch','/super/outlets/'+t.outletId,admin,{timezone:'America/New_York',policy_version:0,reason:TEST_REASON}).expect(200);
    await correct([add('IN','2026-11-01T04:00:00Z'),add('OUT','2026-11-02T05:00:00Z'),add('IN','2026-03-08T05:00:00Z'),add('OUT','2026-03-09T04:00:00Z')],0,false);
    expect((await day('2026-11-01')).metrics.accepted_seconds).toBe(25*3600);expect((await day('2026-03-08')).metrics.accepted_seconds).toBe(23*3600);
  });
  it('separates paired pending and rejected hours and unknown unquantified observations',async()=>{
    const events=[{...t.hwEvent('OFFLINE',1),captured_at:'2026-11-18T04:00:00Z'},{...t.hwEvent('OFFLINE',2),intent:'OUT',captured_at:'2026-11-18T06:00:00Z'},{...t.hwEvent('OFFLINE',3),time_quality:'UNKNOWN',captured_at:null,last_sync_at:null}];
    await t.hardware('post','/hardware/events',{events}).expect(200);
    expect((await day('2026-11-18')).metrics.pending_seconds).toBe(7200);
    const rows=(await t.f.migrator.query('SELECT id FROM attendance_private.hw_events WHERE sequence<3 ORDER BY sequence')).rows;
    await correct(rows.map(h=>({kind:'REJECT_HW',target_id:h.id})),0,false);
    const report=(await day('2026-11-18')).metrics;expect(report.pending_seconds).toBe(0);expect(report.rejected_seconds).toBe(7200);expect(report.accepted_seconds).toBe(0);
  });
  it('enforces real date/range validation, pagination, search and spreadsheet-safe export',async()=>{
    await correct([add('IN','2026-11-18T04:00:00Z'),add('OUT','2026-11-18T06:00:00Z')],0,false);
    await t.f.migrator.query('UPDATE attendance_private.users SET name=$2 WHERE id=$1',[t.employee.id,'=HYPERLINK("bad"),\nquoted']);
    const path='/admin/export?outlet_id='+t.outletId+'&from_date=2026-11-18&to_date=2026-11-18';
    const file=await t.f.call('get',path,admin).expect(200);expect(file.headers['content-type']).toMatch(/^text\/csv/);expect(file.headers['content-disposition']).toMatch(/^attachment; filename="Markora-[a-f0-9-]+-2026-11-18-2026-11-18.csv"$/);expect(file.text).toContain('"\'=HYPERLINK(""bad""),\nquoted"');
    await t.f.call('get','/admin/export?outlet_id='+t.outletId+'&from_date=2026-10-01&to_date=2026-11-01',admin).expect(400);
    await t.f.call('get','/admin/reports/summary?outlet_id='+t.outletId+'&from_date=2026-11-18&to_date=2026-11-17',admin).expect(400);
    await t.f.call('get','/admin/reports/day?outlet_id='+t.outletId+'&date=2026-02-30',admin).expect(400);
    expect((await t.f.call('get','/admin/reports/day?outlet_id='+t.outletId+'&date=2026-11-18&search=not-found',admin).expect(200)).body.data.employees).toEqual([]);
    expect((await t.f.call('get','/admin/archives?outlet_id='+t.outletId,admin).expect(200)).body.data).toMatchObject({available:false,items:[]});
  });
});
