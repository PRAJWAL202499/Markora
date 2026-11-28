import type { PoolClient } from 'pg';
import type { RetentionJobInput,RetentionJobResult } from '@markora/contracts';
import type { Database } from '../../db/database.js';
import { HttpError } from '../../http/errors.js';
import { audit } from '../../security/audit.js';
import { loadPrincipal,requireAdmin,type Principal } from '../auth/identity.js';
import { JobCoordinator } from '../jobs/lease.js';
import { archiveDay,type ArchiveOutlet,type ArchiveDay } from './csv.js';
import { ArchiveError } from './dropbox.js';
import { ArchiveService,manifestValid,type ArchiveProof,type ManifestRow } from './service.js';
import { combinePlan,dayKey,emptyCounts,executeDeletion,loadRetentionData,retentionGroups,splitDayKey,totalCounts,type RetentionGroup } from './retention-plan.js';

export function archiveBlock(row:ManifestRow|undefined,now:Date):string|null {
  if(!row)return 'MISSING_ARCHIVE';
  if(now<row.purge_not_before)return 'CUTOFF_NOT_ELAPSED';
  if(row.dirty)return 'ARCHIVE_DIRTY';
  if(row.verified_source_version!==row.required_source_version)return 'ARCHIVE_SOURCE_OUTDATED';
  if(!manifestValid(row))return 'ARCHIVE_UNVERIFIED';
  return null;
}
type Checked = {row:ManifestRow;outlet:ArchiveOutlet;day:ArchiveDay;proof:ArchiveProof};
export class RetentionService {
  constructor(readonly archives:ArchiveService,readonly retentionDatabase:Database|undefined) {}
  private production() {return this.archives.auth.config.environment==='production' || this.archives.auth.config.databaseMode!=='test';}
  private async approval(client:PoolClient,input:RetentionJobInput) {
    if(input.dry_run || !this.production())return null;
    if(!input.owner_approval_id)throw new HttpError(403,'OWNER_AUTHORIZATION_REQUIRED','Production purge requires a run-bound owner approval from the private migration operator.');
    const row=(await client.query<{id:string;max_rows:number}>("SELECT id,max_rows FROM attendance_private.retention_owner_approvals WHERE id=$1 AND run_id=$2 AND expires_at>clock_timestamp() AND revoked_at IS NULL AND used_at IS NULL FOR UPDATE",[input.owner_approval_id,input.run_id])).rows[0];
    if(!row)throw new HttpError(403,'OWNER_AUTHORIZATION_REQUIRED','The owner approval is missing, expired, revoked or already used.');
    return row;
  }
  private async authority(client:PoolClient,principal:Principal|undefined,exclusive:boolean) {
    if(exclusive) {
      const locked=(await client.query<{locked:boolean}>("SELECT pg_try_advisory_xact_lock(hashtextextended('markora:administration',0)) AS locked")).rows[0]!.locked;
      if(!locked)throw new HttpError(409,'JOB_ALREADY_RUNNING','Attendance administration is busy. Retry this retention run.');
    }
    if(principal)requireAdmin(await loadPrincipal(client,principal.session.id),true);
  }
  async run(input:RetentionJobInput,principal?:Principal):Promise<RetentionJobResult> {
    const runtime=this.archives.auth.database,database=input.dry_run?runtime:this.retentionDatabase;
    if(!database)throw new HttpError(503,'DEPENDENCY_UNAVAILABLE','The separate retention connection is not configured.',true);
    if(principal)await runtime.transaction(client=>this.archives.authority(client,principal,true));
    if(!input.dry_run) {
      await database.checkReady();
      // The role check is independent of the optional owner's approval.
      await database.transaction(async client=>{
        if((await client.query<{role:string}>('SELECT current_user AS role')).rows[0]!.role!=='markora_retention')throw new HttpError(403,'RETENTION_ROLE_REQUIRED','Deletion requires the isolated retention role.');
        if(this.production() && !input.owner_approval_id)await this.approval(client,input);
      });
    }
    const jobs=new JobCoordinator(database),begin=await jobs.begin('APPLY_RETENTION',input.run_id,input);
    if(begin.replay)return begin.replay as RetentionJobResult;
    const lease=begin.lease!,deadline=Date.now()+45000,signal=AbortSignal.timeout(45000);
    const result:RetentionJobResult={run_id:input.run_id,status:'RUNNING',started_at:lease.startedAt.toISOString(),finished_at:null,attempt_count:lease.attemptCount,dry_run:input.dry_run,eligible_count:0,blocked_count:0,skipped_count:0,proposed:emptyCounts(),deleted:emptyCounts(),reasons:[],remaining:false,error_code:null};
    try {
      const initial=await database.transaction(async client=>{await jobs.heartbeat(client,lease);await this.authority(client,principal,false);return loadRetentionData(client);});
      const groups=retentionGroups(initial),outlets=new Map(initial.outlets.map(o=>[o.id,o])),manifestMap=new Map(initial.manifests.map(m=>[dayKey(m.outlet_id,m.business_date),m]));
      const possible=[...new Set(groups.flatMap(g=>[...g.dates]))].sort((a,b)=>(manifestMap.get(a)?.retention_checked_at?.getTime() ?? 0)-(manifestMap.get(b)?.retention_checked_at?.getTime() ?? 0)||splitDayKey(a).date.localeCompare(splitDayKey(b).date)||a.localeCompare(b));
      const selected:string[]=[];
      for(const key of possible) {
        const d=splitDayKey(key),outlet=outlets.get(d.outlet_id)!;
        const end=manifestMap.get(key)?.business_day_end_utc ?? (await runtime.transaction(client=>archiveDay(client,d.date,outlet.timezone))).end;
        if(end<=initial.now)selected.push(key);
        if(selected.length===input.max_dates)break;
      }
      const selectedSet=new Set(selected),checked=new Map<string,Checked>(),errors=new Map<string,string>(),failedVerification=new Map<string,{row:ManifestRow;code:string;retry:number}>();
      for(const key of selected) {
        const row=manifestMap.get(key),block=archiveBlock(row,initial.now);
        if(block){errors.set(key,block);continue;}
        if(Date.now()>=deadline){errors.set(key,'VERIFICATION_TIME_BUDGET');result.remaining=true;continue;}
        try {
          const outlet=outlets.get(row!.outlet_id)!,day=await runtime.transaction(client=>archiveDay(client,row!.business_date,outlet.timezone));
          const proof=await this.archives.verify(row!,outlet,day,signal);
          checked.set(key,{row:row!,outlet,day,proof});
        } catch(error) {
          const code=signal.aborted?'VERIFICATION_TIME_BUDGET':error instanceof ArchiveError?error.code:'DROPBOX_UNAVAILABLE';
          errors.set(key,code);
          if(code==='VERIFICATION_TIME_BUDGET')result.remaining=true;
          else failedVerification.set(key,{row:row!,code,retry:error instanceof ArchiveError?error.retryAfterSeconds:0});
        }
        await database.transaction(client=>jobs.heartbeat(client,lease));
      }
      return await database.transaction(async client=>{
        await jobs.heartbeat(client,lease);await this.authority(client,principal,true);
        const approval=await this.approval(client,input),cap=Math.min(input.batch_size,approval?.max_rows ?? input.batch_size);
        // Ordered manifest locks plus the exclusive administration gate protect
        // counters, state, projections and all dependency-aware deletion SQL.
        const lockIds=selected.map(k=>manifestMap.get(k)?.id).filter((id):id is string=>Boolean(id)).sort();
        if(lockIds.length)await client.query('SELECT id FROM attendance_private.archive_manifests WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[lockIds]);
        const data=await loadRetentionData(client),currentGroups=retentionGroups(data),currentMap=new Map(data.manifests.map(m=>[dayKey(m.outlet_id,m.business_date),m]));
        for(const [key,failure] of failedVerification)if(await this.archives.invalidate(client,failure.row,failure.code,failure.retry)) {
          Object.assign(currentMap.get(key)!,{status:'FAILED',dirty:true,last_error_code:failure.code});
        }
        const currentProjection=new Map<string,Awaited<ReturnType<ArchiveService['projection']>>>();
        for(const [key,value] of checked) {
          const row=currentMap.get(key),block=archiveBlock(row,data.now);
          if(block){errors.set(key,block);continue;}
          if(row!.required_source_version!==value.proof.sourceVersion || row!.sha256!==value.proof.sha256 || row!.dropbox_file_id!==value.proof.file.id || row!.dropbox_revision!==value.proof.file.rev || row!.dropbox_path!==value.proof.file.path_display || Number(row!.file_size)!==value.proof.file.size){errors.set(key,'ARCHIVE_SOURCE_OUTDATED');continue;}
          const projection=await this.archives.projection(client,row!,value.outlet,value.day,value.proof.records);
          if(projection.sha256!==value.proof.sha256 || projection.sourceProjection!==row!.source_projection || projection.rowCount!==row!.row_count){
            errors.set(key,'ARCHIVE_SOURCE_MISMATCH');
            if(await this.archives.invalidate(client,value.row,'ARCHIVE_SOURCE_MISMATCH'))Object.assign(row!,{status:'FAILED',dirty:true,last_error_code:'ARCHIVE_SOURCE_MISMATCH'});
            continue;
          }
          currentProjection.set(key,projection);
        }
        const chosen:RetentionGroup[]=[],reasons=new Map<string,{outlet_id:string;date:string;reason:string;detail_count:number}>();
        const add=(g:RetentionGroup,reason:string)=>{for(const key of g.dates)if(selectedSet.has(key)){const k=key+'/'+reason,existing=reasons.get(k);if(existing)existing.detail_count+=totalCounts(combinePlan(data,[g]).counts);else reasons.set(k,{...splitDayKey(key),reason,detail_count:totalCounts(combinePlan(data,[g]).counts)});}};
        for(const g of currentGroups.filter(g=>[...g.dates].some(k=>selectedSet.has(k)))) {
          const blockers=new Set(g.reasons);
          for(const key of g.dates) {
            const row=currentMap.get(key),block=archiveBlock(row,data.now);
            if(block)blockers.add(block);
            if(errors.has(key))blockers.add(errors.get(key)!);
            else if(!selectedSet.has(key))blockers.add('DEPENDENT_DATE_OUTSIDE_BATCH');
            else if(!block && !currentProjection.has(key))blockers.add('ARCHIVE_NOT_REVERIFIED');
          }
          if(blockers.size){result.blocked_count++;for(const reason of blockers)add(g,reason);continue;}
          const proposed=combinePlan(data,[...chosen,g]);
          if(totalCounts(proposed.counts)>cap){result.skipped_count++;add(g,'BATCH_LIMIT');result.remaining=true;continue;}
          chosen.push(g);result.eligible_count++;
        }
        const plan=combinePlan(data,chosen);result.proposed=plan.counts;result.reasons=[...reasons.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.outlet_id.localeCompare(b.outlet_id)||a.reason.localeCompare(b.reason));
        result.remaining ||= possible.some(key=>!selectedSet.has(key));
        if(!input.dry_run && totalCounts(plan.counts)>0) {
          const tombstones:{archive:string;type:string;id:string}[]=[];
          for(const key of new Set(chosen.flatMap(g=>[...g.dates]))) {
            const row=currentMap.get(key)!,projection=currentProjection.get(key)!;
            for(const record of projection.records.filter(r=>r.dependencies.length>0 && r.dependencies.every(d=>plan.nodes.has(d))))tombstones.push({archive:row.id,type:record.values.record_type,id:record.values.record_id});
          }
          for(let offset=0;offset<tombstones.length;offset+=500) {
            const batch=tombstones.slice(offset,offset+500);
            await client.query('INSERT INTO attendance_private.archive_row_tombstones(archive_id,record_type,record_id) SELECT * FROM unnest($1::uuid[],$2::text[],$3::text[]) ON CONFLICT DO NOTHING',[batch.map(r=>r.archive),batch.map(r=>r.type),batch.map(r=>r.id)]);
          }
          result.deleted=await executeDeletion(client,data,plan);
          if(approval)await client.query('UPDATE attendance_private.retention_owner_approvals SET used_at=clock_timestamp() WHERE id=$1',[approval.id]);
        }
        for(const key of selected) {
          const row=currentMap.get(key);if(!row)continue;
          const deletedHere=!input.dry_run && chosen.some(g=>g.dates.has(key));
          const remaining=currentGroups.filter(g=>g.dates.has(key) && (input.dry_run || !chosen.includes(g)));
          const count=remaining.reduce((n,g)=>n+Object.entries(g.ids).reduce((sum,[,ids])=>sum+ids.size,0),0);
          await client.query('UPDATE attendance_private.archive_manifests SET live_detail_count=$2,retention_checked_at=clock_timestamp(),retention_block_reasons=$3,purged_at=CASE WHEN $4 THEN COALESCE(purged_at,clock_timestamp()) ELSE purged_at END WHERE id=$1',[row.id,count,[...new Set(result.reasons.filter(r=>dayKey(r.outlet_id,r.date)===key).map(r=>r.reason))],deletedHere]);
        }
        await audit(client,{actorType:principal?'USER':'SYSTEM',actorId:principal?.user.id ?? null,action:input.dry_run?'RETENTION_DRY_RUN':'RETENTION_APPLIED',targetId:input.run_id,requestId:input.run_id,metadata:{dry_run:input.dry_run,proposed_rows:totalCounts(result.proposed),deleted_rows:totalCounts(result.deleted),blocked_groups:result.blocked_count,owner_approval_id:approval?.id ?? null}});
        return await jobs.finishWithin(client,lease,result,'COMPLETED',totalCounts(result.deleted)) as RetentionJobResult;
      });
    } catch(error) {
      result.deleted=emptyCounts();
      result.error_code=error instanceof ArchiveError?error.code:error instanceof HttpError?error.code:'RETENTION_FAILED';
      await jobs.finish(lease,result,'FAILED',0,result.error_code).catch(()=>undefined);
      throw error;
    }
  }
}
