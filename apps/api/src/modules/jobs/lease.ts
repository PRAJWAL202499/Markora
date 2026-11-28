import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../db/database.js';
import { HttpError } from '../../http/errors.js';
import { ArchiveError, sha256 } from '../archives/dropbox.js';

export type JobLease = { name:'ARCHIVE_ATTENDANCE'|'APPLY_RETENTION';runId:string;token:string;startedAt:Date;attemptCount:number };
export class JobCoordinator {
  constructor(readonly database:Database) {}
  async begin(name:JobLease['name'],runId:string,input:unknown) {
    return this.database.transaction(async client=>{
      if (!(await client.query<{locked:boolean}>("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked",['markora:job:'+name])).rows[0]!.locked) throw new HttpError(409,'JOB_ALREADY_RUNNING','This job is already running.');
      if (!(await client.query<{locked:boolean}>("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked",['markora:job-run:'+runId])).rows[0]!.locked) throw new HttpError(409,'JOB_ALREADY_RUNNING','This run ID is already being used.');
      const hash=sha256(JSON.stringify(input));
      const prior=(await client.query<{name:string;input_hash:string|null;status:string;result:unknown;attempt_count:number}>('SELECT * FROM attendance_private.job_runs WHERE run_id=$1 FOR UPDATE',[runId])).rows[0];
      if(prior && (prior.name!==name || prior.input_hash!==hash)) throw new HttpError(409,'IDEMPOTENCY_CONFLICT','This run ID was used for a different job request.');
      if(prior?.status==='COMPLETED' && prior.result) return {replay:prior.result,lease:null};
      const active=(await client.query<{run_id:string;expires_at:Date}>('SELECT * FROM attendance_private.job_leases WHERE name=$1 FOR UPDATE',[name])).rows[0];
      const now=(await client.query<{now:Date}>('SELECT clock_timestamp() AS now')).rows[0]!.now;
      if(active && active.expires_at>now) throw new HttpError(409,'JOB_ALREADY_RUNNING','This job is already running. Retry after its lease expires.');
      if(active)await client.query("UPDATE attendance_private.job_runs SET status='FAILED',finished_at=$2,error_code='JOB_LEASE_EXPIRED',result=CASE WHEN result IS NULL THEN NULL ELSE result || jsonb_build_object('status','FAILED','finished_at',$2::timestamptz) END WHERE run_id=$1 AND status='RUNNING'",[active.run_id,now]);
      const row=(await client.query<{started_at:Date;attempt_count:number}>("INSERT INTO attendance_private.job_runs(run_id,name,status,input_hash,heartbeat_at) VALUES($1,$2,'RUNNING',$3,$4) ON CONFLICT(run_id) DO UPDATE SET status='RUNNING',attempt_count=job_runs.attempt_count+1,finished_at=NULL,error_code=NULL,heartbeat_at=$4 RETURNING started_at,attempt_count",[runId,name,hash,now])).rows[0]!;
      const token=randomUUID();
      await client.query("INSERT INTO attendance_private.job_leases(name,run_id,token,expires_at) VALUES($1,$2,$3,$4::timestamptz+INTERVAL '120 seconds') ON CONFLICT(name) DO UPDATE SET run_id=$2,token=$3,expires_at=EXCLUDED.expires_at",[name,runId,token,now]);
      return {replay:null,lease:{name,runId,token,startedAt:row.started_at,attemptCount:row.attempt_count} satisfies JobLease};
    });
  }
  async heartbeat(client:PoolClient,lease:JobLease) {
    const result=await client.query("UPDATE attendance_private.job_leases SET expires_at=clock_timestamp()+INTERVAL '120 seconds' WHERE name=$1 AND run_id=$2 AND token=$3 AND expires_at>clock_timestamp() RETURNING token",[lease.name,lease.runId,lease.token]);
    if(result.rowCount!==1) throw new ArchiveError('JOB_LEASE_LOST');
    await client.query('UPDATE attendance_private.job_runs SET heartbeat_at=clock_timestamp() WHERE run_id=$1',[lease.runId]);
  }
  async finish(lease:JobLease,result:unknown,status:'COMPLETED'|'FAILED',processed:number,errorCode:string|null=null) {
    return this.database.transaction(client=>this.finishWithin(client,lease,result,status,processed,errorCode));
  }
  async finishWithin(client:PoolClient,lease:JobLease,result:unknown,status:'COMPLETED'|'FAILED',processed:number,errorCode:string|null=null) {
      await this.heartbeat(client,lease);
      const row=(await client.query<{finished_at:Date}>("UPDATE attendance_private.job_runs SET status=$2,processed_count=$3,finished_at=clock_timestamp(),error_code=$4 WHERE run_id=$1 RETURNING finished_at",[lease.runId,status,processed,errorCode])).rows[0]!;
      const saved={...result as Record<string,unknown>,status,finished_at:row.finished_at.toISOString()};
      await client.query('UPDATE attendance_private.job_runs SET result=$2 WHERE run_id=$1',[lease.runId,JSON.stringify(saved)]);
      await client.query('UPDATE attendance_private.job_leases SET expires_at=clock_timestamp() WHERE name=$1 AND token=$2',[lease.name,lease.token]);
      return saved;
  }
}
