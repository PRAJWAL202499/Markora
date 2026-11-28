import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { p03Fixture } from './p03-fixture.js';
import { TEST_ORIGIN,type TestSession } from './p02-fixture.js';
import { createApp } from '../../apps/api/src/app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { AuthService } from '../../apps/api/src/modules/auth/service.js';
import { ArchiveService,manifestSelect,type ManifestRow } from '../../apps/api/src/modules/archives/service.js';
import { RetentionService } from '../../apps/api/src/modules/archives/retention.js';
import { archiveDay,localDate } from '../../apps/api/src/modules/archives/csv.js';
import { MockDropbox } from '../p07-dropbox-mock.js';
export async function p07Fixture(apiBase?:string) {
  const t=await p03Fixture(apiBase),f=t.f,mock=new MockDropbox(),store=mock.client(),auth=new AuthService(f.db,f.config),archives=new ArchiveService(auth,store);
  const retentionDb=new Database({...f.config,databaseUrl:f.config.retentionDatabaseUrl},f.logger,'markora_retention'),retention=new RetentionService(archives,retentionDb),app=createApp(f.config,f.db,f.logger,{archiveStore:store,retentionDatabase:retentionDb});
  const call=(method:'get'|'post',path:string,session?:TestSession,body?:unknown)=>{
    const q=request(apiBase ?? app)[method]('/api/v1'+path);if(session){q.set('Authorization','Bearer '+session.access);if(session.channel==='BROWSER')q.set('Origin',TEST_ORIGIN).set('X-CSRF-Token',session.csrf).set('Cookie',session.cookie);}if(body!==undefined)q.set('Content-Type','application/json').send(JSON.stringify(body));return q;
  };
  async function seed(start:Date,end:Date|null,employee=t.employee.id,outlet=t.outletId,current=true) {
    const membership=(await f.migrator.query<{id:string}>('SELECT id FROM attendance_private.outlet_memberships WHERE user_id=$1 AND outlet_id=$2',[employee,outlet])).rows[0]!.id,inId=randomUUID(),outId=end?randomUUID():null,id=randomUUID();
    await f.migrator.query('BEGIN');
    try {
      for(const [event,intent,time] of [[inId,'IN',start],[outId,'OUT',end]] as const)if(event && time)await f.migrator.query("INSERT INTO attendance_private.attendance_events(id,employee_id,outlet_id,membership_id,intent,source,effective_at,received_at,request_hash,state_version) VALUES($1,$2,$3,$4,$5,'ADMIN',$6,$6,$7,1)",[event,employee,outlet,membership,intent,time,'a'.repeat(64)]);
      await f.migrator.query('INSERT INTO attendance_private.attendance_sessions(id,employee_id,outlet_id,in_event_id,out_event_id,starts_at,ends_at,projection_version,review_status) VALUES($1,$2,$3,$4,$5,$6,$7,1,$8)',[id,employee,outlet,inId,outId,start,end,end?'REVIEWED':'INCOMPLETE']);
      if(current)await f.migrator.query('UPDATE attendance_private.attendance_state SET state=$2,version=version+$3,projection_version=projection_version+$3,open_session_id=$4,current_outlet_id=$5,last_accepted_at=$6 WHERE employee_id=$1',[employee,end?'OUT':'IN',end?2:1,end?null:id,outlet,end ?? start]);
      await f.migrator.query('COMMIT');
    }catch(error){await f.migrator.query('ROLLBACK');throw error;}
    return {id,inId,outId,start,end,employee,outlet,date:localDate(start,'Asia/Kolkata')};
  }
  async function expired(days=12,employee=t.employee.id,outlet=t.outletId) {
    const date=new Date(Date.now()-days*86400000).toISOString().slice(0,10),s=await seed(new Date(date+'T04:00:00Z'),new Date(date+'T12:00:00Z'),employee,outlet);
    await seed(new Date(Date.now()-20000),new Date(Date.now()-10000),employee,outlet);return s;
  }
  async function manifest(date:string,outlet=t.outletId){return (await f.migrator.query<ManifestRow>(manifestSelect+'WHERE m.outlet_id=$1 AND m.business_date=$2',[outlet,date])).rows[0]!;}
  return {t,f,mock,auth,archives,retention,retentionDb,app,call,seed,expired,manifest,async day(date:string,outlet=t.outletId){const o=await archives.outlet(await Promise.resolve(f.migrator),outlet);return archiveDay(f.migrator,date,o.timezone);},async setup(){await t.setup();mock.files.clear();mock.history.clear();mock.calls=[];mock.uploads=0;mock.refreshes=0;mock.fault=null;mock.onUpload=undefined;mock.onDownload=undefined;await f.migrator.query('TRUNCATE attendance_private.job_leases,attendance_private.job_runs');await f.migrator.query("UPDATE attendance_private.outlet_memberships SET valid_from='2026-01-01' WHERE user_id=$1",[t.employee.id]);await f.migrator.query("UPDATE attendance_private.fingerprint_bindings SET valid_from='2026-01-01' WHERE employee_id=$1",[t.employee.id]);},async archive(max=100){return archives.run({run_id:randomUUID(),max_dates:max});},async close(){await retentionDb.close();await f.close();}};
}
export type P07Fixture=Awaited<ReturnType<typeof p07Fixture>>;
