import { randomUUID } from 'node:crypto';
import type { AuthService } from '../auth/service.js';
import { HttpError } from '../../http/errors.js';
import { serverNow } from '../attendance/engine.js';
import { audit } from '../../security/audit.js';
import { loadPrincipal, requireAdmin, type Principal } from '../auth/identity.js';

export class JobService {
  constructor(readonly auth:AuthService) {}
  async scan(runId:string, principal?:Principal) {
    try { return await this.auth.database.transaction(async client=>{
      const lease=(await client.query<{locked:boolean}>("SELECT pg_try_advisory_xact_lock(hashtextextended('markora:scan-stale-sessions',0)) AS locked")).rows[0]!.locked;
      if (!lease) throw new HttpError(409,'JOB_ALREADY_RUNNING','A stale-session scan is already running.');
      if (!(await client.query<{locked:boolean}>("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked",['markora:job-run:'+runId])).rows[0]!.locked) throw new HttpError(409,'JOB_ALREADY_RUNNING','This run ID is already being used.');
      await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('markora:administration',0))");
      if (principal) requireAdmin(await loadPrincipal(client,principal.session.id),true);
      const prior=(await client.query('SELECT * FROM attendance_private.job_runs WHERE run_id=$1',[runId])).rows[0];
      if (prior?.name && prior.name!=='SCAN_STALE_SESSIONS')throw new HttpError(409,'IDEMPOTENCY_CONFLICT','This run ID was used for a different job request.');
      if (prior) return jobView(prior);
      await client.query("INSERT INTO attendance_private.job_runs (run_id,name,status) VALUES ($1,'SCAN_STALE_SESSIONS','RUNNING')",[runId]);
      // Share the administration gate to avoid replacing sessions during this scan.
      const now=await serverNow(client);
      const overdue=(await client.query("SELECT s.* FROM attendance_private.attendance_sessions s WHERE s.ends_at IS NULL AND s.review_status<>'FLAGGED' AND s.starts_at <= $1::timestamptz - ($2 * INTERVAL '1 hour') ORDER BY s.starts_at,s.id LIMIT 500 FOR UPDATE OF s",[now,this.auth.config.staleSessionHours])).rows;
      for (const s of overdue) {
        await client.query("INSERT INTO attendance_private.review_items (id,session_id,employee_id,outlet_id,cause,created_at) VALUES ($1,$2,$3,$4,'STALE_OPEN_SESSION',$5) ON CONFLICT (session_id) WHERE session_id IS NOT NULL DO UPDATE SET status='OPEN'",[randomUUID(),s.id,s.employee_id,s.outlet_id,now]);
        await client.query("UPDATE attendance_private.attendance_sessions SET review_status='FLAGGED' WHERE id=$1 AND ends_at IS NULL",[s.id]);
      }
      await audit(client,{actorType:'SYSTEM',actorId:null,action:'STALE_SESSIONS_SCANNED',targetId:runId,outletId:null,requestId:runId,metadata:{processed_count:overdue.length,threshold_hours:this.auth.config.staleSessionHours}});
      const row=(await client.query("UPDATE attendance_private.job_runs SET status='COMPLETED',processed_count=$2,finished_at=$3 WHERE run_id=$1 RETURNING *",[runId,overdue.length,now])).rows[0]!;
      return jobView(row);
    }); } catch(error) {
      if (!(error instanceof HttpError) || error.status>=500) {
        await this.auth.database.transaction(async client=>{
          await client.query("INSERT INTO attendance_private.job_runs (run_id,name,status,finished_at,error_code) VALUES ($1,'SCAN_STALE_SESSIONS','FAILED',clock_timestamp(),'SCAN_FAILED') ON CONFLICT (run_id) DO NOTHING",[runId]);
        }).catch(()=>undefined);
      }
      throw error;
    }
  }
}
export function jobView(row:{run_id:string;status:string;processed_count:number;finished_at:Date|null}) { return {run_id:row.run_id,status:row.status,processed_count:row.processed_count,finished_at:row.finished_at?.toISOString() ?? null}; }
