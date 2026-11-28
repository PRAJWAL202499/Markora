import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { ArchiveJobInput, ArchiveJobResult, ArchiveQuery } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { audit } from '../../security/audit.js';
import { loadPrincipal,requireAdmin,requireOutlet,type Principal } from '../auth/identity.js';
import { AccountService } from '../accounts/service.js';
import { attendanceGate } from '../attendance/engine.js';
import { JobCoordinator,type JobLease } from '../jobs/lease.js';
import { archiveDay,ARCHIVE_SCHEMA_VERSION,SOURCE_PROJECTION_VERSION,loadArchiveRecords,parseArchive,recordKey,serializeArchive,type ArchiveOutlet,type ArchiveDay,type ArchiveRecord } from './csv.js';
import { ArchiveError,archivePath,sha256,verifyFile,verifyDownload,type ArchiveStore,type DropboxFile } from './dropbox.js';

export type ManifestRow = {id:string;outlet_id:string;business_date:string;business_day_end_utc:Date;purge_not_before:Date;required_source_version:string;verified_source_version:string|null;status:'PENDING'|'UPLOADED'|'VERIFIED'|'FAILED';dirty:boolean;dropbox_file_id:string|null;dropbox_path:string|null;dropbox_revision:string|null;file_size:string|null;sha256:string|null;row_count:number|null;schema_version:string|null;source_projection:string|null;created_at:Date;generated_at:Date|null;uploaded_at:Date|null;verified_at:Date|null;attempt_count:number;last_error_code:string|null;next_retry_at:Date|null;purged_at:Date|null;live_detail_count:number;retention_checked_at:Date|null;retention_block_reasons:string[]};
export const manifestSelect="SELECT m.*,to_char(m.business_date,'YYYY-MM-DD') AS business_date FROM attendance_private.archive_manifests m ";
export type ArchiveProof = {file:DropboxFile;bytes:Buffer;records:ArchiveRecord[];sha256:string;sourceVersion:string};
export function manifestValid(row:ManifestRow) {
  return row.status==='VERIFIED' && !row.dirty && row.verified_source_version===row.required_source_version && row.dropbox_file_id && row.dropbox_path && row.dropbox_revision && row.file_size!==null && row.sha256 && row.row_count!==null && row.schema_version===ARCHIVE_SCHEMA_VERSION && row.source_projection?.startsWith(SOURCE_PROJECTION_VERSION+':') && row.verified_at && row.uploaded_at;
}
function storedFile(row:ManifestRow):DropboxFile {
  if(!row.dropbox_file_id || !row.dropbox_path || !row.dropbox_revision || row.file_size===null || !row.sha256) throw new ArchiveError('ARCHIVE_METADATA_INCOMPLETE');
  return {id:row.dropbox_file_id,path_display:row.dropbox_path,path_lower:row.dropbox_path.toLowerCase(),rev:row.dropbox_revision,size:Number(row.file_size)};
}
const codeOf=(error:unknown)=>error instanceof ArchiveError?error.code:'ARCHIVE_PERSISTENCE_FAILED';
export class ArchiveService {
  readonly accounts:AccountService;
  readonly jobs:JobCoordinator;
  constructor(readonly auth:import('../auth/service.js').AuthService,readonly store:ArchiveStore|undefined) {
    this.accounts=new AccountService(auth);this.jobs=new JobCoordinator(auth.database);
  }
  async authority(client:PoolClient,principal?:Principal,superOnly=false) {
    await attendanceGate(client);
    if(principal) {const current=await loadPrincipal(client,principal.session.id);requireAdmin(current,superOnly);return current;}
    return undefined;
  }
  path(outlet:ArchiveOutlet,date:string) {return archivePath(this.auth.config.dropboxRootPath,outlet.code,date);}
  async outlet(client:PoolClient,id:string):Promise<ArchiveOutlet> {
    return this.accounts.outlet(client,id);
  }
  async manifest(client:PoolClient,id:string,lock=false):Promise<ManifestRow> {
    const row=(await client.query<ManifestRow>(manifestSelect+'WHERE m.id=$1'+(lock?' FOR UPDATE OF m':''),[id])).rows[0];
    if(!row) throw new HttpError(404,'RESOURCE_NOT_FOUND','The archive was not found.');
    return row;
  }
  private configured():ArchiveStore {
    if(!this.store) throw new HttpError(503,'DEPENDENCY_UNAVAILABLE','Private Dropbox archives are not configured.',true);
    return this.store;
  }
  async projection(client:PoolClient,row:ManifestRow,outlet:ArchiveOutlet,day:ArchiveDay,previous:ArchiveRecord[]=[]) {
    const tombstones=(await client.query<{record_type:string;record_id:string}>('SELECT record_type,record_id FROM attendance_private.archive_row_tombstones WHERE archive_id=$1',[row.id])).rows;
    const keys=new Set(tombstones.map(t=>t.record_type+':'+t.record_id));
    const frozen=previous.filter(r=>keys.has(recordKey(r)));
    if(frozen.length!==keys.size) throw new ArchiveError('ARCHIVE_FROZEN_SOURCE_MISSING');
    return serializeArchive(outlet,day,[...frozen,...await loadArchiveRecords(client,outlet,day)]);
  }
  async verify(row:ManifestRow,outlet:ArchiveOutlet,day:ArchiveDay,signal?:AbortSignal):Promise<ArchiveProof> {
    if(!manifestValid(row)) throw new ArchiveError(row.dirty?'ARCHIVE_DIRTY':row.verified_source_version!==row.required_source_version?'ARCHIVE_SOURCE_OUTDATED':'ARCHIVE_UNVERIFIED');
    const expected=storedFile(row),path=this.path(outlet,row.business_date),store=this.configured();
    if(expected.path_display!==path) throw new ArchiveError('ARCHIVE_PATH_MISMATCH');
    const current=await store.metadata(path,signal);
    if(!current) throw new ArchiveError('ARCHIVE_FILE_MISSING');
    verifyFile(current,{path,id:expected.id,rev:expected.rev,size:expected.size});
    const downloaded=await store.download(expected,signal);
    verifyDownload(downloaded,expected,row.sha256!);
    const records=parseArchive(downloaded.bytes,outlet,day),canonical=serializeArchive(outlet,day,records);
    if(canonical.sha256!==row.sha256 || canonical.sourceProjection!==row.source_projection || canonical.rowCount!==row.row_count) throw new ArchiveError('ARCHIVE_SOURCE_MISMATCH');
    return {file:expected,bytes:downloaded.bytes,records,sha256:row.sha256!,sourceVersion:row.required_source_version};
  }
  async invalidate(client:PoolClient,row:ManifestRow,code:string,retryAfterSeconds=0) {
    if(!manifestValid(row))return false;
    // Fence an observed failure to the exact generation. A correction or a newer
    // job must not be overwritten by a slow download/retention verification.
    const changed=await client.query("UPDATE attendance_private.archive_manifests SET status='FAILED',dirty=true,last_error_code=$2,next_retry_at=clock_timestamp()+GREATEST($3,30)*INTERVAL '1 second' WHERE id=$1 AND status='VERIFIED' AND NOT dirty AND required_source_version=$4 AND verified_source_version=$4 AND sha256=$5 AND dropbox_file_id=$6 AND dropbox_path=$7 AND dropbox_revision=$8 AND file_size=$9 AND attempt_count=$10",[row.id,code,retryAfterSeconds,row.required_source_version,row.sha256,row.dropbox_file_id,row.dropbox_path,row.dropbox_revision,row.file_size,row.attempt_count]);
    return changed.rowCount===1;
  }
  list(principal:Principal,input:ArchiveQuery) {
    return this.auth.database.transaction(async client=>{
      const current=(await this.authority(client,principal))!;requireOutlet(current,input.outlet_id);
      const outlet=await this.outlet(client,input.outlet_id);
      if(input.from_date && input.to_date && input.from_date>input.to_date) throw new HttpError(400,'DATE_RANGE_INVALID','Choose an ordered local-date range.');
      if(!this.store) return {available:false,message:'Private Dropbox archives are not configured. Live attendance remains available.',items:[],next_cursor:null};
      const context=['archives',current.user.id,outlet.id,input.from_date ?? '',input.to_date ?? ''].join(':');
      const cursor=this.accounts.pagination.read(input.cursor,context);
      const rows=(await client.query<ManifestRow>(manifestSelect+"WHERE m.outlet_id=$1 AND m.business_day_end_utc<=clock_timestamp() AND ($2::date IS NULL OR m.business_date>=$2) AND ($3::date IS NULL OR m.business_date<=$3) AND ($4::uuid IS NULL OR m.id>$4) ORDER BY m.id LIMIT $5",[outlet.id,input.from_date ?? null,input.to_date ?? null,cursor?.id ?? null,input.limit+1])).rows;
      const page=this.accounts.pagination.page(rows,input.limit,context);
      return {available:true,message:'Private daily CSVs are download-only. Live PostgreSQL detail may remain for retention exceptions.',items:page.items.map(row=>manifestView(row,outlet)),next_cursor:page.next_cursor};
    },'REPEATABLE READ');
  }
  async download(principal:Principal,id:string,requestId:string) {
    let context:{row:ManifestRow;outlet:ArchiveOutlet;day:ArchiveDay}|undefined;
    try {
      context=await this.auth.database.transaction(async client=>{
        const current=(await this.authority(client,principal))!,row=await this.manifest(client,id);requireOutlet(current,row.outlet_id);
        const outlet=await this.outlet(client,row.outlet_id),day=await archiveDay(client,row.business_date,outlet.timezone);
        await audit(client,{actorType:'USER',actorId:current.user.id,action:'ARCHIVE_DOWNLOAD_REQUESTED',targetId:id,outletId:row.outlet_id,requestId,metadata:{business_date:row.business_date}});
        return {row,outlet,day};
      });
      const proof=await this.verify(context.row,context.outlet,context.day);
      await this.auth.database.transaction(async client=>{
        const current=(await this.authority(client,principal))!,row=await this.manifest(client,id);requireOutlet(current,row.outlet_id);
        if(!manifestValid(row) || row.sha256!==proof.sha256 || row.required_source_version!==proof.sourceVersion || row.dropbox_revision!==proof.file.rev) throw new ArchiveError('ARCHIVE_SOURCE_OUTDATED');
        const projection=await this.projection(client,row,context!.outlet,context!.day,proof.records);
        if(projection.sha256!==proof.sha256) throw new ArchiveError('ARCHIVE_SOURCE_OUTDATED');
        await audit(client,{actorType:'USER',actorId:current.user.id,action:'ARCHIVE_DOWNLOADED',targetId:id,outletId:row.outlet_id,requestId,metadata:{business_date:row.business_date,bytes:proof.bytes.length}});
      },'REPEATABLE READ');
      return {bytes:proof.bytes,filename:'attendance_'+context.outlet.code+'_'+context.row.business_date+'.csv'};
    } catch(error) {
      if(context) await this.auth.database.transaction(async client=>{
        if(error instanceof ArchiveError)await this.invalidate(client,context!.row,error.code,error.retryAfterSeconds);
        await audit(client,{actorType:'USER',actorId:principal.user.id,action:'ARCHIVE_DOWNLOAD_FAILED',targetId:id,outletId:context!.row.outlet_id,requestId,metadata:{business_date:context!.row.business_date,error_category:codeOf(error)}});
      }).catch(()=>undefined);
      if(error instanceof ArchiveError) throw new HttpError(error.code==='ARCHIVE_DIRTY' || error.code==='ARCHIVE_SOURCE_OUTDATED'?409:503,error.code,'The current verified archive is unavailable. Refresh the listing or retry after the archive job succeeds.',true);
      throw error;
    }
  }
  async seed(client:PoolClient,maxDates:number) {
    // Completed local dates only. Generate a bounded set of missing empty days as
    // metadata rows, without synthesizing absence or attendance.
    await client.query("INSERT INTO attendance_private.archive_manifests(outlet_id,business_date,business_day_end_utc,purge_not_before) SELECT o.id,d::date,attendance_private.archive_day_end(d::date,o.timezone),attendance_private.archive_purge_deadline(d::date,o.timezone) FROM attendance_private.outlets o CROSS JOIN LATERAL generate_series(LEAST((o.created_at AT TIME ZONE o.timezone)::date,COALESCE((o.first_accepted_at AT TIME ZONE o.timezone)::date,(o.created_at AT TIME ZONE o.timezone)::date))::timestamp,((clock_timestamp() AT TIME ZONE o.timezone)::date-1)::timestamp,INTERVAL '1 day') d WHERE NOT EXISTS (SELECT 1 FROM attendance_private.archive_manifests m WHERE m.outlet_id=o.id AND m.business_date=d::date) ORDER BY d,o.id LIMIT $1 ON CONFLICT(outlet_id,business_date) DO NOTHING",[maxDates]);
  }
  async run(input:ArchiveJobInput,principal?:Principal):Promise<ArchiveJobResult> {
    this.configured();
    if(principal) await this.auth.database.transaction(client=>this.authority(client,principal,true));
    const start=await this.jobs.begin('ARCHIVE_ATTENDANCE',input.run_id,input);
    if(start.replay) return start.replay as ArchiveJobResult;
    const lease=start.lease!,deadline=Date.now()+45000,signal=AbortSignal.timeout(45000);
    const result:ArchiveJobResult={run_id:input.run_id,status:'RUNNING',started_at:lease.startedAt.toISOString(),finished_at:null,attempt_count:lease.attemptCount,processed_count:0,verified_count:0,failed_count:0,remaining:false,errors:[]};
    try {
      const ids=await this.auth.database.transaction(async client=>{
        await this.jobs.heartbeat(client,lease);await this.authority(client,principal,true);await this.seed(client,input.max_dates);
        return (await client.query<{id:string}>("SELECT id FROM attendance_private.archive_manifests WHERE business_day_end_utc<=clock_timestamp() AND (dirty OR status<>'VERIFIED') AND (next_retry_at IS NULL OR next_retry_at<=clock_timestamp()) ORDER BY business_date,outlet_id LIMIT $1",[input.max_dates])).rows.map(r=>r.id);
      });
      for(const id of ids) {
        if(Date.now()>deadline) {result.remaining=true;break;}
        try {await this.build(id,lease,principal,signal);result.verified_count++;}
        catch(error) {
          if(error instanceof HttpError || error instanceof ArchiveError && error.code==='JOB_LEASE_LOST') throw error;
          const row=await this.auth.database.transaction(client=>this.manifest(client,id));
          result.failed_count++;result.errors.push({outlet_id:row.outlet_id,date:row.business_date,code:codeOf(error)});
        }
        result.processed_count++;
      }
      result.remaining ||= await this.auth.database.transaction(async client=>(await client.query("SELECT 1 FROM attendance_private.archive_manifests WHERE business_day_end_utc<=clock_timestamp() AND (dirty OR status<>'VERIFIED') LIMIT 1")).rowCount!==0);
      return await this.jobs.finish(lease,result,result.failed_count?'FAILED':'COMPLETED',result.processed_count,result.failed_count?'ARCHIVE_RETRY_REQUIRED':null) as ArchiveJobResult;
    } catch(error) {
      await this.jobs.finish(lease,result,'FAILED',result.processed_count,codeOf(error)).catch(()=>undefined);throw error;
    }
  }
  private async build(id:string,lease:JobLease,principal?:Principal,signal?:AbortSignal) {
    let attemptId:string|undefined;
    try {
      const baseline=await this.auth.database.transaction(async client=>{
        await this.jobs.heartbeat(client,lease);await this.authority(client,principal,true);
        const row=await this.manifest(client,id),outlet=await this.outlet(client,row.outlet_id),day=await archiveDay(client,row.business_date,outlet.timezone);
        return {row,outlet,day};
      });
      let previous:ArchiveRecord[]=[];
      if(baseline.row.purged_at) {
        const downloaded=await this.configured().download(storedFile(baseline.row),signal);
        verifyDownload(downloaded,storedFile(baseline.row),baseline.row.sha256!);
        previous=parseArchive(downloaded.bytes,baseline.outlet,baseline.day);
      }
      const prepared=await this.auth.database.transaction(async client=>{
        await this.jobs.heartbeat(client,lease);await this.authority(client,principal,true);
        const row=await this.manifest(client,id,true);
        if(row.purged_at?.getTime()!==baseline.row.purged_at?.getTime() || row.sha256!==baseline.row.sha256) throw new ArchiveError('ARCHIVE_SOURCE_CHANGED');
        const projection=await this.projection(client,row,baseline.outlet,baseline.day,previous),attempt=randomUUID();attemptId=attempt;
        await client.query("INSERT INTO attendance_private.archive_attempts(id,archive_id,run_id,source_version,status,expected_sha256,expected_size,row_count,source_projection) VALUES($1,$2,$3,$4,'GENERATED',$5,$6,$7,$8)",[attempt,row.id,lease.runId,row.required_source_version,projection.sha256,projection.bytes.length,projection.rowCount,projection.sourceProjection]);
        await client.query("UPDATE attendance_private.archive_manifests SET status='PENDING',dirty=true,attempt_count=attempt_count+1,generated_at=clock_timestamp(),last_error_code=NULL WHERE id=$1",[id]);
        return {row,...projection,path:this.path(baseline.outlet,row.business_date)};
      },'REPEATABLE READ');
      const store=this.configured();let file=await store.metadata(prepared.path,signal),same=false;
      if(file) {
        verifyFile(file,{path:prepared.path,size:file.size});
        if(file.size===prepared.bytes.length) {
          const downloaded=await store.download(file,signal);verifyFile(downloaded.metadata,{path:prepared.path,id:file.id,rev:file.rev,size:file.size});
          same=downloaded.bytes.length===file.size && sha256(downloaded.bytes)===prepared.sha256;
        }
      }
      if(!same) {
        await this.auth.database.transaction(client=>this.jobs.heartbeat(client,lease));
        file=await store.upload(prepared.path,prepared.bytes,file?.rev,signal);
      }
      if(!file) throw new ArchiveError('ARCHIVE_FILE_MISSING');
      verifyFile(file,{path:prepared.path,size:prepared.bytes.length});
      const remote=await store.metadata(prepared.path,signal);
      if(!remote) throw new ArchiveError('ARCHIVE_FILE_MISSING');
      verifyFile(remote,{path:prepared.path,id:file.id,rev:file.rev,size:prepared.bytes.length});
      await this.auth.database.transaction(async client=>{
        await this.jobs.heartbeat(client,lease);
        await client.query("UPDATE attendance_private.archive_attempts SET status='UPLOADED',dropbox_file_id=$2,dropbox_path=$3,dropbox_revision=$4,uploaded_at=clock_timestamp() WHERE id=$1",[attemptId,file!.id,prepared.path,file!.rev]);
        await client.query("UPDATE attendance_private.archive_manifests SET status='UPLOADED' WHERE id=$1 AND required_source_version=$2",[id,prepared.row.required_source_version]);
      });
      verifyDownload(await store.download(file,signal),file,prepared.sha256);
      await this.auth.database.transaction(async client=>{
        await this.jobs.heartbeat(client,lease);await this.authority(client,principal,true);
        const row=await this.manifest(client,id,true);
        if(row.required_source_version!==prepared.row.required_source_version) throw new ArchiveError('ARCHIVE_SOURCE_CHANGED');
        const current=await this.projection(client,row,baseline.outlet,baseline.day,previous);
        if(current.sha256!==prepared.sha256) throw new ArchiveError('ARCHIVE_SOURCE_CHANGED');
        await client.query("UPDATE attendance_private.archive_manifests SET status='VERIFIED',dirty=false,verified_source_version=$2,dropbox_file_id=$3,dropbox_path=$4,dropbox_revision=$5,file_size=$6,sha256=$7,row_count=$8,schema_version=$9,source_projection=$10,uploaded_at=clock_timestamp(),verified_at=clock_timestamp(),last_error_code=NULL,next_retry_at=NULL,live_detail_count=$11 WHERE id=$1",[id,row.required_source_version,file!.id,prepared.path,file!.rev,prepared.bytes.length,prepared.sha256,prepared.rowCount,ARCHIVE_SCHEMA_VERSION,prepared.sourceProjection,current.records.filter(r=>r.values.record_type!=='DAY' && r.dependencies.length>0).length]);
        await client.query("UPDATE attendance_private.archive_attempts SET status='VERIFIED',finished_at=clock_timestamp() WHERE id=$1",[attemptId]);
        await audit(client,{actorType:'SYSTEM',action:'ARCHIVE_VERIFIED',targetId:id,outletId:row.outlet_id,requestId:lease.runId,metadata:{business_date:row.business_date,bytes:prepared.bytes.length,rows:prepared.rowCount,source_version:Number(row.required_source_version)}});
      },'REPEATABLE READ');
    } catch(error) {
      if(!(error instanceof ArchiveError && error.code==='JOB_LEASE_LOST')) await this.auth.database.transaction(async client=>{
        await this.jobs.heartbeat(client,lease);
        const code=codeOf(error),retry=error instanceof ArchiveError?error.retryAfterSeconds:0;
        await client.query("UPDATE attendance_private.archive_manifests SET status='FAILED',dirty=true,last_error_code=$2,next_retry_at=clock_timestamp()+GREATEST($3,LEAST(3600,30*power(2,LEAST(attempt_count,7))))*INTERVAL '1 second' WHERE id=$1",[id,code,retry]);
        if(attemptId) await client.query("UPDATE attendance_private.archive_attempts SET status=$2,error_code=$3,retry_after_seconds=$4,finished_at=clock_timestamp() WHERE id=$1",[attemptId,code==='ARCHIVE_SOURCE_CHANGED'?'OUTDATED':'FAILED',code,retry]);
      }).catch(()=>undefined);
      throw error;
    }
  }
}
export function manifestView(row:ManifestRow,outlet:ArchiveOutlet) {
  return {id:row.id,outlet_id:row.outlet_id,outlet_code:outlet.code,date:row.business_date,timezone:outlet.timezone,verification_status:row.status,dirty:row.dirty,required_source_version:Number(row.required_source_version),verified_source_version:row.verified_source_version?Number(row.verified_source_version):null,schema_version:row.schema_version,source_projection:row.source_projection,file_size:row.file_size===null?null:Number(row.file_size),row_count:row.row_count,sha256:row.sha256,revision:row.dropbox_revision,created_at:row.created_at.toISOString(),uploaded_at:row.uploaded_at?.toISOString() ?? null,verified_at:row.verified_at?.toISOString() ?? null,purge_not_before:row.purge_not_before.toISOString(),purged_at:row.purged_at?.toISOString() ?? null,live_detail_count:row.live_detail_count,retention_block_reasons:row.retention_block_reasons,attempt_count:row.attempt_count,last_error_code:row.last_error_code,next_retry_at:row.next_retry_at?.toISOString() ?? null,downloadable:Boolean(manifestValid(row))};
}
