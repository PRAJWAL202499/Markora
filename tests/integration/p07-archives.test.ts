import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { afterAll,beforeAll,beforeEach,describe,expect,it } from 'vitest';
import request from 'supertest';
import { archiveDay,loadArchiveRecords,parseArchive,serializeArchive } from '../../apps/api/src/modules/archives/csv.js';
import { ArchiveService } from '../../apps/api/src/modules/archives/service.js';
import { AuthService } from '../../apps/api/src/modules/auth/service.js';
import { Database } from '../../apps/api/src/db/database.js';
import { createApp } from '../../apps/api/src/app.js';
import { JobCoordinator } from '../../apps/api/src/modules/jobs/lease.js';
import { JobService } from '../../apps/api/src/modules/jobs/service.js';
import { p07Fixture,type P07Fixture } from './p07-fixture.js';
import { TEST_REASON } from './p02-fixture.js';
let f:P07Fixture;
beforeAll(async()=>{f=await p07Fixture();});beforeEach(async()=>{await f.setup();});afterAll(async()=>{await f.close();});
const input=()=>({run_id:randomUUID(),max_dates:100});
async function correct(operations:unknown[]) {
  const admin=(await f.f.superAdmin()).session,version=Number((await f.f.migrator.query('SELECT projection_version FROM attendance_private.attendance_state WHERE employee_id=$1',[f.t.employee.id])).rows[0].projection_version),body={projection_version:version,reason:TEST_REASON,operations};
  const preview=(await f.call('post','/admin/employees/'+f.t.employee.id+'/corrections/preview',admin,body).expect(200)).body.data;
  return f.call('post','/admin/employees/'+f.t.employee.id+'/corrections/commit',admin,{...body,preview_token:preview.preview_token,idempotency_key:randomUUID(),acknowledge_current_state_change:false}).expect(200);
}
describe('P07 real PostgreSQL archives and Express authorization with mocked Dropbox',()=>{
  it('generates deterministic retained CSVs, splits overnight duration and invents no OUT',async()=>{
    const date=new Date(Date.now()-12*86400000).toISOString().slice(0,10),start=new Date(date+'T18:00:00Z'),end=new Date(start.getTime()+7200000);await f.seed(start,end);
    const outlet=await f.archives.outlet(f.f.migrator,f.t.outletId),first=await archiveDay(f.f.migrator,date,outlet.timezone),next=await archiveDay(f.f.migrator,new Date(Date.parse(date)+86400000).toISOString().slice(0,10),outlet.timezone);
    const a=serializeArchive(outlet,first,await loadArchiveRecords(f.f.migrator,outlet,first)),b=serializeArchive(outlet,first,await loadArchiveRecords(f.f.migrator,outlet,first));expect(a.bytes.equals(b.bytes)).toBe(true);
    const second=parseArchive(serializeArchive(outlet,next,await loadArchiveRecords(f.f.migrator,outlet,next)).bytes,outlet,next);expect(parseArchive(a.bytes,outlet,first).find(r=>r.values.record_type==='SESSION')!.values.overlap_seconds).toBe('1800');expect(second.find(r=>r.values.record_type==='SESSION')!.values.overlap_seconds).toBe('5400');
    await f.seed(new Date(end.getTime()+3600000),null);const rows=await loadArchiveRecords(f.f.migrator,outlet,next);expect(rows.find(r=>r.values.status==='INCOMPLETE')!.values.ends_at_utc).toBe('');expect(rows.some(r=>r.values.status==='ABSENT')).toBe(false);
  });
  it('becomes VERIFIED only after metadata and downloaded exact-byte verification',async()=>{
    const s=await f.expired();let observed:string|undefined;
    f.mock.onDownload=async()=>{observed=(await f.manifest(s.date)).status;expect((await f.manifest(s.date)).verified_at).toBeNull();};
    expect((await f.archive()).verified_count).toBeGreaterThan(0);expect(observed).toBe('UPLOADED');const row=await f.manifest(s.date);expect(row.status).toBe('VERIFIED');expect(row.verified_source_version).toBe(row.required_source_version);expect(row.dropbox_path).toMatch(/\/AttendanceArchive\/[^/]+\/\d{4}\/\d{2}\/attendance_[A-Z0-9_-]+_\d{4}-\d{2}-\d{2}\.csv$/);expect(row.file_size).toBe(String(f.mock.files.get(row.dropbox_path!)!.bytes.length));
  });
  it.each(['upload','path','revision','size','checksum','download-revision'])('never verifies %s failure and records retry information',async fault=>{
    const s=await f.expired();f.mock.fault=fault;const result=await f.archive();expect(result.status).toBe('FAILED');const row=await f.manifest(s.date);expect(row.status).toBe('FAILED');expect(row.dirty).toBe(true);expect(row.verified_at).toBeNull();expect(row.last_error_code).toBeTruthy();expect(row.next_retry_at).not.toBeNull();
  });
  it('replays duplicate scheduled invocations and retries a failed run after its backoff',async()=>{
    const s=await f.expired(),job=input();f.mock.fault='upload';expect((await f.archives.run(job)).status).toBe('FAILED');f.mock.fault=null;await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET next_retry_at=NULL');const recovered=await f.archives.run(job);expect(recovered.attempt_count).toBe(2);const uploads=f.mock.uploads;expect(await f.archives.run(job)).toEqual(recovered);expect(f.mock.uploads).toBe(uploads);expect((await f.manifest(s.date)).status).toBe('VERIFIED');
    await expect(f.archives.run({...job,max_dates:1})).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'});
  });
  it('catches up missed completed dates including metadata-only empty business days',async()=>{
    await f.f.migrator.query("UPDATE attendance_private.outlets SET created_at=clock_timestamp()-INTERVAL '3 days' WHERE id=$1",[f.t.outletId]);const result=await f.archive();expect(result.verified_count).toBe(3);const rows=(await f.f.migrator.query('SELECT row_count FROM attendance_private.archive_manifests')).rows;expect(rows.every(r=>r.row_count===1)).toBe(true);
  });
  it('recovers a successful upload followed by manifest persistence failure without another upload',async()=>{
    const s=await f.expired();await f.f.migrator.query("CREATE FUNCTION attendance_private.p07_fail_verified() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status='VERIFIED' THEN RAISE EXCEPTION 'Disposable persistence failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER p07_fail_verified BEFORE UPDATE ON attendance_private.archive_manifests FOR EACH ROW EXECUTE FUNCTION attendance_private.p07_fail_verified()");
    try {expect((await f.archive()).status).toBe('FAILED');expect(f.mock.uploads).toBeGreaterThan(0);expect((await f.manifest(s.date)).verified_at).toBeNull();}
    finally {await f.f.migrator.query('DROP TRIGGER p07_fail_verified ON attendance_private.archive_manifests; DROP FUNCTION attendance_private.p07_fail_verified()');}
    const uploads=f.mock.uploads;await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET next_retry_at=NULL');expect((await f.archive()).status).toBe('COMPLETED');expect(f.mock.uploads).toBe(uploads);
  });
  it('serializes two independent archive workers with a durable lease',async()=>{
    await f.expired();let release!:()=>void,arrived!:()=>void;const barrier=new Promise<void>(r=>{release=r;}),ready=new Promise<void>(r=>{arrived=r;});f.mock.onUpload=async()=>{arrived();await barrier;};
    const otherDb=new Database(f.f.config,f.f.logger),other=new ArchiveService(new AuthService(otherDb,f.f.config),f.mock.client());const running=f.archive();await ready;
    try {await expect(other.run(input())).rejects.toMatchObject({code:'JOB_ALREADY_RUNNING'});}
    finally {release();await running;await otherDb.close();}
    expect((await f.f.migrator.query('SELECT count(*) FROM attendance_private.archive_manifests WHERE status=\'VERIFIED\'')).rows[0].count).toBe(String(f.mock.uploads));
  });
  it('marks corrected dates dirty, blocks old downloads and re-verifies the changed CSV',async()=>{
    const s=await f.expired();await f.archive();const old=await f.manifest(s.date),admin=(await f.f.superAdmin()).session;
    await correct([{kind:'VOID_EVENT',target_id:s.inId},{kind:'VOID_EVENT',target_id:s.outId},{kind:'ADD',intent:'IN',effective_at:new Date(s.start.getTime()+3600000).toISOString()},{kind:'ADD',intent:'OUT',effective_at:new Date(s.end!.getTime()+3600000).toISOString()}]);
    const dirty=await f.manifest(s.date);expect(dirty.dirty).toBe(true);expect(Number(dirty.required_source_version)).toBeGreaterThan(Number(old.required_source_version));await f.call('get','/admin/archives/'+old.id+'/download',admin).expect(409);
    expect((await f.archive()).status).toBe('COMPLETED');const current=await f.manifest(s.date);expect(current.sha256).not.toBe(old.sha256);expect(current.dropbox_revision).not.toBe(old.dropbox_revision);expect(current.status).toBe('VERIFIED');expect(f.mock.files.get(current.dropbox_path!)!.bytes.toString()).toContain('VOIDED');
  });
  it('rejects stale generated source when a correction commits during upload',async()=>{
    const s=await f.expired();let changed=false;f.mock.onUpload=async()=>{if(!changed){changed=true;await correct([{kind:'VOID_EVENT',target_id:s.inId},{kind:'VOID_EVENT',target_id:s.outId}]);}};
    const result=await f.archive();expect(result.failed_count).toBe(1);expect((await f.manifest(s.date)).dirty).toBe(true);expect((await f.f.migrator.query("SELECT status FROM attendance_private.archive_attempts WHERE status='OUTDATED'")).rowCount).toBe(1);await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET next_retry_at=NULL');expect((await f.archive()).status).toBe('COMPLETED');
  });
  it('enforces own-outlet list/download and allows super-admin cross-outlet access with download audit',async()=>{
    const s=await f.expired();await f.archive();const manifest=await f.manifest(s.date),superAdmin=(await f.f.superAdmin()).session,admin=(await f.f.outletAdmin(superAdmin,f.t.outletId)).session,other=await f.f.outlet(superAdmin),otherAdmin=(await f.f.outletAdmin(superAdmin,other)).session;
    const list=(await f.call('get','/admin/archives?outlet_id='+f.t.outletId,admin).expect(200)).body.data;expect(list.items[0].downloadable).toBe(true);const file=await f.call('get','/admin/archives/'+manifest.id+'/download',admin).expect(200);expect(file.headers['content-type']).toMatch(/^text\/csv/);expect(file.headers['content-disposition']).toMatch(/^attachment; filename="attendance_[A-Z0-9_-]+_\d{4}-\d{2}-\d{2}\.csv"$/);expect(file.headers['cache-control']).toBe('no-store');
    await f.call('get','/admin/archives?outlet_id='+f.t.outletId,otherAdmin).expect(404);await f.call('get','/admin/archives/'+manifest.id+'/download',otherAdmin).expect(404);await f.call('get','/admin/archives/'+manifest.id+'/download',superAdmin).expect(200);await f.call('get','/admin/archives?outlet_id='+other,superAdmin).expect(200);
    const audit=(await f.f.migrator.query("SELECT actor_id,outlet_id,target_id,created_at FROM attendance_private.audit_log WHERE action='ARCHIVE_DOWNLOADED' AND actor_id=$1",[admin.userId])).rows[0];expect(audit).toMatchObject({actor_id:admin.userId,outlet_id:f.t.outletId,target_id:manifest.id});expect(audit.created_at).toBeInstanceOf(Date);
  });
  it('filters local dates and binds pagination cursors to actor, outlet and range',async()=>{
    const a=await f.expired();await f.seed(new Date(a.start.getTime()+86400000),new Date(a.end!.getTime()+86400000),undefined,undefined,false);await f.archive();const admin=(await f.f.superAdmin()).session,base='/admin/archives?outlet_id='+f.t.outletId+'&limit=1';
    const first=(await f.call('get',base,admin).expect(200)).body.data;expect(first.items).toHaveLength(1);expect(first.next_cursor).not.toBeNull();const next=(await f.call('get',base+'&cursor='+encodeURIComponent(first.next_cursor),admin).expect(200)).body.data;expect(next.items).toHaveLength(1);expect(next.items[0].id).not.toBe(first.items[0].id);
    const filtered=(await f.call('get',base+'&from_date='+a.date+'&to_date='+a.date,admin).expect(200)).body.data;expect(filtered.items[0].date).toBe(a.date);expect(filtered.next_cursor).toBeNull();await f.call('get',base+'&from_date='+a.date+'&cursor='+encodeURIComponent(first.next_cursor),admin).expect(400);
  });
  it('rejects arbitrary paths/URLs and invalid/expired sessions before returning CSV',async()=>{
    const s=await f.expired();await f.archive();const row=await f.manifest(s.date),admin=(await f.f.superAdmin()).session;
    for(const query of ['path=%2Fprivate','url=https%3A%2F%2Fexample.invalid','dropbox_path=%2Fother']){await f.call('get','/admin/archives/'+row.id+'/download?'+query,admin).expect(400);await f.call('get','/admin/archives?outlet_id='+f.t.outletId+'&'+query,admin).expect(400);}
    await f.call('get','/admin/archives/'+row.id+'/download').expect(401);await f.call('get','/admin/archives/'+row.id+'/download',f.t.employee.session).expect(403);await f.call('get','/admin/archives/'+row.id+'/download',admin).set('Authorization','Bearer invalid').expect(401);
    const expired=await new SignJWT({sid:randomUUID()}).setProtectedHeader({alg:'HS256',typ:'JWT'}).setSubject(admin.userId).setIssuer(f.f.config.auth!.issuer).setAudience('markora:browser').setIssuedAt(1).setExpirationTime(2).sign(f.f.config.auth!.signingKey);await f.call('get','/admin/archives/'+row.id+'/download',admin).set('Authorization','Bearer '+expired).expect(401);
  });
  it.each(['missing','checksum'])('invalidates a %s download, audits the failure and lets the archive job repair it',async fault=>{
    const s=await f.expired();await f.archive();const row=await f.manifest(s.date),admin=(await f.f.superAdmin()).session;
    f.mock.fault=fault;await f.call('get','/admin/archives/'+row.id+'/download',admin).expect(503);
    const failed=await f.manifest(s.date);expect(failed.status).toBe('FAILED');expect(failed.dirty).toBe(true);expect(failed.last_error_code).toBe(fault==='missing'?'ARCHIVE_FILE_MISSING':'ARCHIVE_CHECKSUM_MISMATCH');
    expect((await f.f.migrator.query("SELECT count(*) FROM attendance_private.audit_log WHERE action='ARCHIVE_DOWNLOAD_FAILED' AND target_id=$1",[row.id])).rows[0].count).toBe('1');
    f.mock.fault=null;await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET next_retry_at=NULL');expect((await f.archive()).status).toBe('COMPLETED');await f.call('get','/admin/archives/'+row.id+'/download',admin).expect(200);
  });
  it('fences a stale cloud failure against a newer verified generation',async()=>{
    const s=await f.expired();await f.archive();const old=await f.manifest(s.date);
    await f.f.migrator.query("UPDATE attendance_private.archive_manifests SET status='PENDING',dirty=true WHERE id=$1",[old.id]);await f.archive();const newer=await f.manifest(s.date);
    expect(newer.attempt_count).toBeGreaterThan(old.attempt_count);expect(await f.f.db.transaction(client=>f.archives.invalidate(client,old,'ARCHIVE_FILE_MISSING'))).toBe(false);expect((await f.manifest(s.date)).status).toBe('VERIFIED');
  });
  it('recovers expired leases, records the abandoned run and fences the old worker',async()=>{
    const jobs=new JobCoordinator(f.f.db),old=input(),lease=(await jobs.begin('ARCHIVE_ATTENDANCE',old.run_id,old)).lease!;
    await f.f.migrator.query("UPDATE attendance_private.job_leases SET expires_at=clock_timestamp()-INTERVAL '1 second'");
    const next=input(),recovered=(await jobs.begin('ARCHIVE_ATTENDANCE',next.run_id,next)).lease!;
    expect((await f.f.migrator.query('SELECT status,error_code,finished_at FROM attendance_private.job_runs WHERE run_id=$1',[old.run_id])).rows[0]).toMatchObject({status:'FAILED',error_code:'JOB_LEASE_EXPIRED',finished_at:expect.any(Date)});
    await expect(f.f.db.transaction(client=>jobs.heartbeat(client,lease))).rejects.toMatchObject({code:'JOB_LEASE_LOST'});await jobs.finish(recovered,{},'COMPLETED',0);
    await expect(new JobService(f.auth).scan(next.run_id)).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'});
  });
  it('requires the configured Job token, keeps it off admin routes and denies outlet admins job execution',async()=>{
    const token=Buffer.alloc(32,7).toString('base64url'),app=createApp({...f.f.config,jobToken:token},f.f.db,f.f.logger,{archiveStore:f.mock.client(),retentionDatabase:f.retentionDb}),s=await f.expired();
    for(const bad of ['bad',Buffer.alloc(32,8).toString('base64url')])await request(app).post('/api/v1/jobs/archive-attendance').set('Authorization','Job '+bad).send(input()).expect(401);
    const archived=(await request(app).post('/api/v1/jobs/archive-attendance').set('Authorization','Job '+token).send(input()).expect(200)).body.data;expect(archived.status).toBe('COMPLETED');expect((await f.manifest(s.date)).status).toBe('VERIFIED');
    const dry=(await request(app).post('/api/v1/jobs/apply-retention').set('Authorization','Job '+token).send({run_id:randomUUID()}).expect(200)).body.data;expect(dry.dry_run).toBe(true);expect(dry.deleted.attendance_events).toBe(0);
    await request(app).get('/api/v1/admin/archives?outlet_id='+f.t.outletId).set('Authorization','Job '+token).expect(401);
    const admin=(await f.f.outletAdmin((await f.f.superAdmin()).session,f.t.outletId)).session;await f.call('post','/jobs/archive-attendance',admin,input()).expect(403);
  });
  it('has unique outlet/date manifests and rejects incomplete VERIFIED metadata transactionally',async()=>{
    const s=await f.expired();await expect(f.f.migrator.query('INSERT INTO attendance_private.archive_manifests(outlet_id,business_date,business_day_end_utc,purge_not_before) VALUES($1,$2,now(),now())',[f.t.outletId,s.date])).rejects.toMatchObject({code:'23505'});
    await expect(f.f.migrator.query("UPDATE attendance_private.archive_manifests SET status='VERIFIED',dirty=false,verified_source_version=required_source_version WHERE outlet_id=$1 AND business_date=$2",[f.t.outletId,s.date])).rejects.toMatchObject({code:'23514'});expect((await f.manifest(s.date)).status).toBe('PENDING');
  });
});
