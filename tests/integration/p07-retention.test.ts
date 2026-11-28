import { randomUUID } from 'node:crypto';
import { afterAll,beforeAll,beforeEach,describe,expect,it,vi } from 'vitest';
import { p07Fixture,type P07Fixture } from './p07-fixture.js';
import { RetentionService } from '../../apps/api/src/modules/archives/retention.js';
import { ArchiveService } from '../../apps/api/src/modules/archives/service.js';
import { AuthService } from '../../apps/api/src/modules/auth/service.js';
import { canonicalJson,bodyHash } from '../../apps/api/src/modules/attendance/signing.js';
import { TEST_REASON } from './p02-fixture.js';
import { issueRetentionApproval,revokeRetentionApproval } from '../../apps/api/src/modules/archives/owner-approval.js';
let f:P07Fixture;
beforeAll(async()=>{f=await p07Fixture();});beforeEach(async()=>{await f.setup();});afterAll(async()=>{await f.close();});
const run=(dry=false,batch=500,max=100)=>({run_id:randomUUID(),dry_run:dry,batch_size:batch,max_dates:max});
const count=async()=>(await f.f.migrator.query('SELECT count(*) AS count FROM attendance_private.attendance_events')).rows[0].count;
async function correction(operations:unknown[],employee=f.t.employee.id) {
  const admin=(await f.f.superAdmin()).session,version=Number((await f.f.migrator.query('SELECT projection_version FROM attendance_private.attendance_state WHERE employee_id=$1',[employee])).rows[0].projection_version),body={projection_version:version,reason:TEST_REASON,operations};
  const preview=(await f.call('post','/admin/employees/'+employee+'/corrections/preview',admin,body).expect(200)).body.data;
  return f.call('post','/admin/employees/'+employee+'/corrections/commit',admin,{...body,preview_token:preview.preview_token,idempotency_key:randomUUID(),acknowledge_current_state_change:false}).expect(200);
}
describe('P07 disposable PostgreSQL archive-gated retention safety',()=>{
  it.each(['missing','unverified','checksum','revision','size','source-version','source-projection','dirty','row-count','missing-file'])('blocks %s archives with a visible reason and no deletion',async condition=>{
    const s=await f.expired();await f.archive();const m=await f.manifest(s.date),before=await count();
    switch(condition){
      case 'missing':await f.f.migrator.query('DELETE FROM attendance_private.archive_attempts WHERE archive_id=$1',[m.id]);await f.f.migrator.query('DELETE FROM attendance_private.archive_manifests WHERE id=$1',[m.id]);break;
      case 'unverified':await f.f.migrator.query("UPDATE attendance_private.archive_manifests SET status='UPLOADED' WHERE id=$1",[m.id]);break;
      case 'checksum':await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET sha256=$2 WHERE id=$1',[m.id,'b'.repeat(64)]);break;
      case 'revision':await f.f.migrator.query("UPDATE attendance_private.archive_manifests SET dropbox_revision='wrong-revision' WHERE id=$1",[m.id]);break;
      case 'size':await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET file_size=file_size+1 WHERE id=$1',[m.id]);break;
      case 'source-version':await f.f.migrator.query("UPDATE attendance_private.archive_manifests SET status='PENDING',verified_source_version=required_source_version-1 WHERE id=$1",[m.id]);break;
      case 'source-projection':await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET source_projection=$2 WHERE id=$1',[m.id,'markora.attendance.projection.v1:'+ 'c'.repeat(64)]);break;
      case 'dirty':await f.f.migrator.query("UPDATE attendance_private.archive_manifests SET status='PENDING',dirty=true WHERE id=$1",[m.id]);break;
      case 'row-count':await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET row_count=row_count+1 WHERE id=$1',[m.id]);break;
      case 'missing-file':f.mock.files.delete(m.dropbox_path!);break;
    }
    const result=await f.retention.run(run());expect(result.deleted.attendance_events).toBe(0);expect(result.blocked_count).toBeGreaterThan(0);expect(result.reasons.length).toBeGreaterThan(0);expect(await count()).toBe(before);
    if(condition!=='missing')expect((await f.manifest(s.date)).retention_block_reasons.length).toBeGreaterThan(0);
    if(['checksum','revision','size','source-projection','row-count','missing-file'].includes(condition)) {
      const blocked=await f.manifest(s.date);expect(blocked.status).toBe('FAILED');expect(blocked.retention_block_reasons).toContain('ARCHIVE_DIRTY');expect(blocked.retention_block_reasons).toContain(blocked.last_error_code);
    }
  });
  it('deletes a complete eligible group in the actual FK order, preserving current state and configuration',async()=>{
    const s=await f.expired(),state=(await f.f.migrator.query('SELECT * FROM attendance_private.attendance_state')).rows;
    const binding=(await f.f.migrator.query('SELECT id FROM attendance_private.fingerprint_bindings WHERE employee_id=$1',[f.t.employee.id])).rows[0].id;
    const hardware:ReturnType<typeof f.t.hwEvent>[]=[];
    await f.f.migrator.query('BEGIN');
    try {
      for(const [id,intent,time,sequence] of [[s.inId,'IN',s.start,70],[s.outId!,'OUT',s.end!,71]] as const){
        const event={...f.t.hwEvent('ONLINE',sequence),time_quality:'SYNCED' as const,last_sync_at:new Date(time.getTime()-1000).toISOString(),intent,captured_at:time.toISOString()},canonical=canonicalJson(event),receipt=randomUUID();hardware.push(event);
        const ack={event_id:event.event_id,sequence,acknowledged:true,disposition:'ACCEPTED',receipt_id:receipt,code:'ACCEPTED',retryable:false,state:intent,state_version:sequence};
        await f.f.migrator.query("INSERT INTO attendance_private.hw_events(id,device_id,event_id,sequence,outlet_id,binding_id,suggested_employee_id,observation,canonical_payload,payload_hash,received_at,ingestion_disposition,ingestion_ack,attendance_event_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8::text::jsonb,$8::text,$9,$10,'ACCEPTED',$11,$12)",[receipt,f.t.terminalId,event.event_id,sequence,f.t.outletId,binding,f.t.employee.id,canonical,bodyHash(canonical),time,JSON.stringify(ack),id]);
        await f.f.migrator.query("UPDATE attendance_private.attendance_events SET source='HW',hw_device_id=$2,hw_event_id=$3,binding_id=$4,captured_at=effective_at WHERE id=$1",[id,f.t.terminalId,event.event_id,binding]);
      }
      await f.f.migrator.query('COMMIT');
    }catch(error){await f.f.migrator.query('ROLLBACK');throw error;}
    await f.archive();const originalAck=(await f.t.hardware('get','/hardware/events/'+hardware[0]!.event_id).expect(200)).body.data.ingestion;
    const result=await f.retention.run(run());expect(result.deleted).toMatchObject({attendance_events:2,attendance_sessions:1,hw_events:2});expect((await f.f.migrator.query('SELECT * FROM attendance_private.attendance_state')).rows).toEqual(state);expect((await f.f.migrator.query('SELECT count(*) FROM attendance_private.fingerprint_bindings')).rows[0].count).toBe('1');expect((await f.f.migrator.query('SELECT count(*) FROM attendance_private.qr_keys')).rows[0].count).not.toBe('0');
    expect((await f.t.hardware('post','/hardware/events',{events:[hardware[0]!]}).expect(200)).body.data.acks[0]).toEqual(originalAck);
    expect((await f.t.hardware('post','/hardware/events',{events:[{...hardware[0]!,intent:'OUT'}]}).expect(200)).body.data.acks[0].code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await f.t.hardware('post','/hardware/events',{events:[{...hardware[0]!,event_id:randomUUID()}]}).expect(200)).body.data.acks[0].code).toBe('SEQUENCE_CONFLICT');
    expect((await f.t.hardware('get','/hardware/events/'+hardware[0]!.event_id).expect(200)).body.data.ingestion).toEqual(originalAck);expect((await f.manifest(s.date)).purged_at).not.toBeNull();
  });
  it('preserves unresolved hardware reviews and all source needed by their employee projection',async()=>{
    const s=await f.expired(),h={...f.t.hwEvent(),captured_at:new Date(s.start.getTime()+3600000).toISOString()};await f.t.hardware('post','/hardware/events',{events:[h]}).expect(200);await f.archive();const result=await f.retention.run(run());expect(result.reasons.some(r=>r.reason==='UNRESOLVED_REVIEW')).toBe(true);expect(result.deleted.attendance_events).toBe(0);expect((await f.f.migrator.query("SELECT count(*) FROM attendance_private.review_items WHERE status='OPEN'")).rows[0].count).toBe('1');
  });
  it('blocks unexpired pending correction previews until resolution or expiry',async()=>{
    const s=await f.expired(),admin=(await f.f.superAdmin()).session,version=Number((await f.f.migrator.query('SELECT projection_version FROM attendance_private.attendance_state')).rows[0].projection_version);await f.call('post','/admin/employees/'+f.t.employee.id+'/corrections/preview',admin,{projection_version:version,reason:TEST_REASON,operations:[{kind:'VOID_EVENT',target_id:s.inId},{kind:'VOID_EVENT',target_id:s.outId}]}).expect(200);await f.archive();const blocked=await f.retention.run(run());expect(blocked.reasons.some(r=>r.reason==='UNRESOLVED_CORRECTION')).toBe(true);expect(blocked.deleted.attendance_events).toBe(0);await f.f.migrator.query("UPDATE attendance_private.correction_holds SET expires_at=clock_timestamp()-INTERVAL '1 second'");expect((await f.retention.run(run())).deleted.attendance_events).toBe(2);
  });
  it('keeps open sessions visible, does not close them and preserves their live state',async()=>{
    const start=new Date(Date.now()-12*86400000),s=await f.seed(start,null);await f.archive();const state=(await f.f.migrator.query('SELECT * FROM attendance_private.attendance_state')).rows[0],result=await f.retention.run(run());expect(result.reasons.some(r=>r.reason==='OPEN_SESSION')).toBe(true);expect(result.deleted.attendance_events).toBe(0);expect((await f.f.migrator.query('SELECT * FROM attendance_private.attendance_state')).rows[0]).toEqual(state);expect((await f.f.migrator.query('SELECT out_event_id,ends_at FROM attendance_private.attendance_sessions WHERE id=$1',[s.id])).rows[0]).toEqual({out_event_id:null,ends_at:null});expect((await f.manifest(s.date)).retention_block_reasons).toContain('OPEN_SESSION');
  });
  it('checks an old open-session exception without starving the next eligible date',async()=>{
    const admin=(await f.f.superAdmin()).session,other=await f.f.employee(admin,f.t.outletId);await f.f.migrator.query("UPDATE attendance_private.outlet_memberships SET valid_from='2026-01-01' WHERE user_id=$1",[other.id]);
    const openDate=new Date(Date.now()-15*86400000).toISOString().slice(0,10),open=await f.seed(new Date(openDate+'T04:00:00Z'),null,other.id),eligible=await f.expired(14);await f.archive();
    const first=await f.retention.run(run(false,500,1));expect(first.deleted.attendance_events).toBe(0);expect(first.reasons.some(r=>r.reason==='OPEN_SESSION')).toBe(true);
    const second=await f.retention.run(run(false,500,1));expect(second.deleted.attendance_events).toBe(2);expect((await f.manifest(eligible.date)).purged_at).not.toBeNull();expect((await f.f.migrator.query('SELECT ends_at FROM attendance_private.attendance_sessions WHERE id=$1',[open.id])).rows[0].ends_at).toBeNull();
  });
  it('stops starting cloud verification when the invocation budget is exhausted',async()=>{
    const first=await f.expired();await f.seed(new Date(first.start.getTime()+86400000),new Date(first.end!.getTime()+86400000),undefined,undefined,false);await f.archive();const now=Date.now(),clock=vi.spyOn(Date,'now').mockReturnValue(now),verify=vi.spyOn(f.archives,'verify');f.mock.onDownload=async()=>{clock.mockReturnValue(now+45001);};
    try {const result=await f.retention.run(run());expect(result.deleted.attendance_events).toBe(2);expect(result.reasons.some(r=>r.reason==='VERIFICATION_TIME_BUDGET')).toBe(true);expect(result.remaining).toBe(true);expect(verify).toHaveBeenCalledTimes(1);}
    finally {clock.mockRestore();verify.mockRestore();}
  });
  it('blocks closed incomplete sessions and logical last-accepted current-state references',async()=>{
    const s=await f.expired();await f.f.migrator.query("UPDATE attendance_private.attendance_sessions SET review_status='FLAGGED' WHERE id=$1",[s.id]);await f.archive();expect((await f.retention.run(run())).reasons.some(r=>r.reason==='INCOMPLETE_SESSION')).toBe(true);
    await f.f.migrator.query("UPDATE attendance_private.attendance_sessions SET review_status='REVIEWED' WHERE id=$1",[s.id]);await f.archive();await f.f.migrator.query('UPDATE attendance_private.attendance_state SET last_accepted_at=$1 WHERE employee_id=$2',[s.end,f.t.employee.id]);const result=await f.retention.run(run());expect(result.deleted.attendance_events).toBe(0);expect(result.reasons.some(r=>r.reason==='CURRENT_STATE_REFERENCE')).toBe(true);
  });
  it('blocks unprocessed outbox work and newly discovered live foreign-key dependencies',async()=>{
    const s=await f.expired();await f.f.migrator.query("INSERT INTO attendance_private.attendance_outbox(id,topic,aggregate_id,payload) VALUES($1,'ATTENDANCE_ACCEPTED',$2,'{}')",[randomUUID(),s.inId]);await f.archive();expect((await f.retention.run(run())).reasons.some(r=>r.reason==='UNPROCESSED_OUTBOX')).toBe(true);await f.f.migrator.query('UPDATE attendance_private.attendance_outbox SET processed_at=clock_timestamp()');
    await f.f.migrator.query('CREATE TABLE attendance_private.p07_dependency_probe(event_id uuid REFERENCES attendance_private.attendance_events(id))');
    try {await f.f.migrator.query('INSERT INTO attendance_private.p07_dependency_probe VALUES($1)',[s.inId]);const result=await f.retention.run(run());expect(result.deleted.attendance_events).toBe(0);expect(result.reasons.some(r=>r.reason==='UNKNOWN_DATABASE_DEPENDENCY')).toBe(true);}
    finally {await f.f.migrator.query('DROP TABLE attendance_private.p07_dependency_probe');}
  });
  it('caps complete deletion groups by total table row counts and resumes remaining work',async()=>{
    const a=await f.expired();await f.seed(new Date(a.start.getTime()+86400000),new Date(a.end!.getTime()+86400000),undefined,undefined,false);await f.archive();const one=await f.retention.run(run(false,3));expect(one.deleted.attendance_events).toBe(2);expect(one.deleted.attendance_sessions).toBe(1);expect(Object.values(one.deleted).reduce((n,v)=>n+v,0)).toBe(3);expect(one.skipped_count).toBe(1);expect(one.reasons.some(r=>r.reason==='BATCH_LIMIT')).toBe(true);expect((await f.retention.run(run(false,3))).deleted.attendance_events).toBe(2);
  });
  it('dry-runs and duplicate runs delete nothing while reporting proposed counts',async()=>{
    await f.expired();await f.archive();const before=await count(),job=run(true),result=await f.retention.run(job);expect(result.proposed.attendance_events).toBe(2);expect(Object.values(result.deleted).every(n=>n===0)).toBe(true);expect(await count()).toBe(before);expect((await f.f.migrator.query('SELECT count(*) FROM attendance_private.attendance_event_tombstones')).rows[0].count).toBe('0');expect(await f.retention.run(job)).toEqual(result);
  });
  it('replays committed purge results without deleting more and rejects altered run intent',async()=>{
    await f.expired();await f.archive();const job=run(),first=await f.retention.run(job),after=await count();expect(await f.retention.run(job)).toEqual(first);expect(await count()).toBe(after);await expect(f.retention.run({...job,batch_size:100})).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'});
  });
  it('rolls back deletion, tombstones, manifests and job counts after a late database failure',async()=>{
    const s=await f.expired();await f.archive();const before=await count();await f.f.migrator.query("CREATE FUNCTION attendance_private.p07_fail_purge() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Disposable delete failure'; END $$; CREATE TRIGGER p07_fail_purge BEFORE DELETE ON attendance_private.attendance_events FOR EACH ROW EXECUTE FUNCTION attendance_private.p07_fail_purge()");
    const job=run();try{await expect(f.retention.run(job)).rejects.toThrow();expect(await count()).toBe(before);expect((await f.f.migrator.query('SELECT count(*) FROM attendance_private.attendance_event_tombstones')).rows[0].count).toBe('0');expect((await f.manifest(s.date)).purged_at).toBeNull();}
    finally {await f.f.migrator.query('DROP TRIGGER p07_fail_purge ON attendance_private.attendance_events; DROP FUNCTION attendance_private.p07_fail_purge()');}
    expect((await f.retention.run(job)).deleted.attendance_events).toBe(2);
  });
  it('requires owner authorization for production mode and rejects expired/run-mismatched approval without deletion',async()=>{
    await f.expired();await f.archive();const production=new RetentionService(new ArchiveService(new AuthService(f.f.db,{...f.f.config,environment:'production'}),f.mock.client()),f.retentionDb),before=await count();await expect(production.run(run())).rejects.toMatchObject({code:'OWNER_AUTHORIZATION_REQUIRED'});
    const approval=randomUUID(),job=run();await f.f.migrator.query("INSERT INTO attendance_private.retention_owner_approvals(id,run_id,owner_name,reason,max_rows,created_at,expires_at) VALUES($1,$2,'Synthetic owner',$3,500,clock_timestamp()-INTERVAL '2 hours',clock_timestamp()-INTERVAL '90 minutes')",[approval,job.run_id,TEST_REASON]);await expect(production.run({...job,owner_approval_id:approval})).rejects.toMatchObject({code:'OWNER_AUTHORIZATION_REQUIRED'});expect(await count()).toBe(before);
  });
  it('issues migration-owner-only capped approvals and consumes them atomically on a disposable production-mode run',async()=>{
    await f.expired();await f.archive();const job=run(),input={runId:job.run_id,owner:'Synthetic owner',reason:TEST_REASON,maxRows:3,minutes:5};
    await expect(f.f.db.withClient(client=>issueRetentionApproval(client,input))).rejects.toMatchObject({code:'MIGRATION_OPERATOR_REQUIRED'});
    await expect(f.retentionDb.withClient(client=>issueRetentionApproval(client,input))).rejects.toMatchObject({code:'MIGRATION_OPERATOR_REQUIRED'});
    const approval=await issueRetentionApproval(f.f.migrator,input),production=new RetentionService(new ArchiveService(new AuthService(f.f.db,{...f.f.config,environment:'production'}),f.mock.client()),f.retentionDb),result=await production.run({...job,owner_approval_id:approval.id});
    expect(Object.values(result.deleted).reduce((n,v)=>n+v,0)).toBe(3);expect((await f.f.migrator.query('SELECT used_at FROM attendance_private.retention_owner_approvals WHERE id=$1',[approval.id])).rows[0].used_at).toBeInstanceOf(Date);expect(await production.run({...job,owner_approval_id:approval.id})).toEqual(result);
    await expect(revokeRetentionApproval(f.f.migrator,approval.id)).rejects.toMatchObject({code:'OWNER_APPROVAL_UNAVAILABLE'});
  });
  it('rejects an excessive approval lifetime and a revoked run-bound owner approval',async()=>{
    await f.expired();await f.archive();const job=run(),input={runId:job.run_id,owner:'Synthetic owner',reason:TEST_REASON,maxRows:500,minutes:61};await expect(issueRetentionApproval(f.f.migrator,input)).rejects.toMatchObject({code:'VALIDATION_ERROR'});
    const approval=await issueRetentionApproval(f.f.migrator,{...input,minutes:5});await revokeRetentionApproval(f.f.migrator,approval.id);const production=new RetentionService(new ArchiveService(new AuthService(f.f.db,{...f.f.config,environment:'production'}),f.mock.client()),f.retentionDb);await expect(production.run({...job,owner_approval_id:approval.id})).rejects.toMatchObject({code:'OWNER_AUTHORIZATION_REQUIRED'});
  });
  it('keeps frozen CSV rows for deleted employees while correcting and re-archiving retained exceptions',async()=>{
    const a=await f.expired(),admin=(await f.f.superAdmin()).session,b=await f.f.employee(admin,f.t.outletId);await f.f.migrator.query("UPDATE attendance_private.outlet_memberships SET valid_from='2026-01-01' WHERE user_id=$1",[b.id]);const bSession=await f.seed(a.start,a.end,b.id);await f.archive();const original=await f.manifest(a.date);expect((await f.retention.run(run())).deleted.attendance_events).toBe(2);expect((await f.manifest(a.date)).live_detail_count).toBeGreaterThan(0);
    await correction([{kind:'VOID_EVENT',target_id:bSession.inId},{kind:'VOID_EVENT',target_id:bSession.outId},{kind:'ADD',intent:'IN',effective_at:new Date(a.start.getTime()+600000).toISOString()},{kind:'ADD',intent:'OUT',effective_at:new Date(a.end!.getTime()+600000).toISOString()}],b.id);expect((await f.manifest(a.date)).dirty).toBe(true);expect((await f.archive()).status).toBe('COMPLETED');const rebuilt=await f.manifest(a.date),bytes=f.mock.files.get(rebuilt.dropbox_path!)!.bytes.toString();expect(bytes).toContain(a.inId);expect(bytes).toContain(b.id);expect(rebuilt.sha256).not.toBe(original.sha256);await f.call('get','/admin/archives/'+rebuilt.id+'/download',admin).expect(200);
    const version=Number((await f.f.migrator.query('SELECT projection_version FROM attendance_private.attendance_state WHERE employee_id=$1',[f.t.employee.id])).rows[0].projection_version);await f.call('post','/admin/employees/'+f.t.employee.id+'/corrections/preview',admin,{projection_version:version,reason:TEST_REASON,operations:[{kind:'ADD',intent:'IN',effective_at:a.start.toISOString()},{kind:'ADD',intent:'OUT',effective_at:a.end!.toISOString()}]}).expect(409);
  });
  it('requires every date of an overnight interval to meet cutoff and batch gates',async()=>{
    const date=new Date(Date.now()-12*86400000).toISOString().slice(0,10),start=new Date(date+'T18:00:00Z'),end=new Date(start.getTime()+7200000);await f.seed(start,end);await f.seed(new Date(Date.now()-20000),new Date(Date.now()-10000));await f.archive();const one=await f.retention.run(run(false,500,1));expect(one.deleted.attendance_events).toBe(0);expect(one.reasons.some(r=>r.reason==='DEPENDENT_DATE_OUTSIDE_BATCH')).toBe(true);expect((await f.retention.run(run())).deleted.attendance_events).toBe(2);
  });
  it('serializes concurrent retention jobs from independent pools and replays the committed result',async()=>{
    await f.expired();await f.archive();let release!:()=>void,arrived!:()=>void;const barrier=new Promise<void>(r=>{release=r;}),ready=new Promise<void>(r=>{arrived=r;});f.mock.onDownload=async()=>{arrived();await barrier;};
    const job=run(),running=f.retention.run(job);await ready;
    const {Database}=await import('../../apps/api/src/db/database.js'),otherDb=new Database({...f.f.config,databaseUrl:f.f.config.retentionDatabaseUrl},f.f.logger,'markora_retention'),other=new RetentionService(f.archives,otherDb);
    try {await expect(other.run(run())).rejects.toMatchObject({code:'JOB_ALREADY_RUNNING'});}
    finally {release();}
    const result=await running;expect(result.deleted.attendance_events).toBe(2);expect(await other.run(job)).toEqual(result);await otherDb.close();
  });
  it('blocks a correction committed after cloud verification starts and before deletion',async()=>{
    const s=await f.expired();await f.archive();let corrected=false;f.mock.onDownload=async()=>{if(!corrected){corrected=true;await correction([{kind:'VOID_EVENT',target_id:s.inId},{kind:'VOID_EVENT',target_id:s.outId}]);}};const result=await f.retention.run(run());expect(result.deleted.attendance_events).toBe(0);expect(result.reasons.some(r=>r.reason==='ARCHIVE_DIRTY')).toBe(true);
  });
  it('deletes resolved reviews, notes and decision chains while preserving correction receipts and audit metadata',async()=>{
    const start=new Date(Date.now()-12*86400000),end=new Date(start.getTime()+3600000);await f.seed(new Date(Date.now()-20000),new Date(Date.now()-10000));
    const inHw={...f.t.hwEvent('OFFLINE',100),captured_at:start.toISOString()},outHw={...f.t.hwEvent('OFFLINE',101),intent:'OUT' as const,captured_at:end.toISOString()};const ack=(await f.t.hardware('post','/hardware/events',{events:[inHw,outHw]}).expect(200)).body.data.acks;
    await correction([{kind:'ACCEPT_HW',target_id:ack[0].receipt_id,effective_at:start.toISOString()},{kind:'ACCEPT_HW',target_id:ack[1].receipt_id,effective_at:end.toISOString()}]);
    const ids=(await f.f.migrator.query("SELECT id FROM attendance_private.attendance_events WHERE source='HW' ORDER BY effective_at")).rows,admin=(await f.f.superAdmin()).session;
    for(const r of (await f.f.migrator.query('SELECT id FROM attendance_private.review_items')).rows)await f.call('post','/admin/reviews/'+r.id+'/resolve',admin,{reason:TEST_REASON}).expect(200);
    await correction(ids.map(e=>({kind:'VOID_EVENT',target_id:e.id})));await f.f.migrator.query('UPDATE attendance_private.attendance_outbox SET processed_at=clock_timestamp()');await f.archive();const receipts=(await f.f.migrator.query('SELECT count(*) FROM attendance_private.correction_receipts')).rows[0].count;
    const result=await f.retention.run(run());expect(result.deleted).toMatchObject({hw_events:2,hw_event_decisions:4,event_decisions:2,review_items:2,review_notes:2,attendance_events:2});expect((await f.f.migrator.query('SELECT count(*) FROM attendance_private.correction_receipts')).rows[0].count).toBe(receipts);expect((await f.f.migrator.query('SELECT reason,detail_purged_at FROM attendance_private.correction_history')).rows.every(c=>c.reason===TEST_REASON && c.detail_purged_at!==null)).toBe(true);expect((await f.f.migrator.query("SELECT count(*) FROM attendance_private.audit_log WHERE action='ATTENDANCE_RECONCILED'")).rows[0].count).toBe('2');
  });
});
