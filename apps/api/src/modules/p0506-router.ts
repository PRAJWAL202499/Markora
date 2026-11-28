import express from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import { p0506Operations, uuidSchema, emptyQuerySchema, pageQuerySchema, dayQuerySchema, rangeQuerySchema, correctionPreviewRequestSchema, correctionCommitSchema, reviewQuerySchema, reasonSchema, employeeHistoryQuerySchema, jobRequestSchema } from '@markora/contracts';
import { HttpError } from '../http/errors.js';
import { DatabaseUnavailableError } from '../db/database.js';
import { equalHash, hashToken } from '../security/crypto.js';
import { AuthService } from './auth/service.js';
import { AccountService } from './accounts/service.js';
import { requireAdmin } from './auth/identity.js';
import { AdminAttendance } from './attendance/admin.js';
import { ReportService } from './reports/service.js';
import { JobService, jobView } from './jobs/service.js';
import { serverNow } from './attendance/engine.js';

function parse<T extends z.ZodType>(schema:T,value:unknown):z.infer<T> {
  const result=schema.safeParse(value);
  if (!result.success) throw new HttpError(400,'VALIDATION_ERROR','Check the request fields and try again.');
  return result.data;
}
export function p0506Router(auth:AuthService|undefined,logger:Logger,archiveAvailable=false) {
  const router=express.Router({caseSensitive:true,strict:true});
  const admin=auth ? new AdminAttendance(new AccountService(auth)):undefined;
  const reports=admin ? new ReportService(admin):undefined,jobs=auth ? new JobService(auth):undefined;
  for (const operation of p0506Operations) router[operation.method](operation.path.replace(/\{([A-Za-z]+)\}/g,':$1'),async(request,response,next)=>{
    let statusStage: 'authorization' | 'readiness' | 'measurement_authority' | 'database_size' | 'operational_counts' | 'latest_scan' | undefined;
    try {
      if (!auth || !admin) throw new HttpError(503,'DEPENDENCY_UNAVAILABLE','Markora attendance administration is not configured.',true);
      if (operation.query) parse(operation.query,request.query); else parse(emptyQuerySchema,request.query);
      if (request.method==='GET' && request.rawBody?.length) throw new HttpError(400,'VALIDATION_ERROR','This endpoint requires an empty body.');
      const authorization=request.get('Authorization');
      const job=operation.path==='/jobs/scan-stale-sessions' && authorization?.startsWith('Job ');
      if (job) {
        const token=authorization!.slice(4);
        if (!auth.config.jobToken || !equalHash(hashToken(token),hashToken(auth.config.jobToken))) throw new HttpError(401,'AUTH_REQUIRED','A configured job credential is required.');
      } else {
        if (!authorization?.startsWith('Bearer ') || authorization.length>3000) throw new HttpError(401,'AUTH_REQUIRED','Sign in to continue.');
        if (operation.path === '/super/system-status') statusStage = 'authorization';
        request.principal=await auth.authorize(authorization.slice(7));
        requireAdmin(request.principal,operation.path.startsWith('/super/') || operation.path.startsWith('/jobs/'));
        if (request.method!=='GET') {auth.validateOrigin(request.get('Origin'));auth.validateCsrf(request.principal.session,request.get('X-CSRF-Token'));}
      }
      const p=request.principal!,rid=response.locals.requestId;
      const id=(key:string)=>parse(uuidSchema,request.params[key]);
      let result:unknown;
      switch (operation.path) {
        case '/admin/reports/outlets': result=await admin.read(p,async(client,current)=>{
          const query=parse(pageQuerySchema,request.query),context='aggregate-outlets:'+current.user.id,cursor=admin.accounts.pagination.read(query.cursor,context);
          const rows=(await client.query('SELECT id,code,name,timezone,active,policy_version FROM attendance_private.outlets WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2',[cursor?.id ?? null,query.limit+1])).rows;
          return admin.accounts.pagination.page(rows,query.limit,context);
        });break;
        case '/admin/reports/day': result=await reports!.day(p,parse(dayQuerySchema,request.query));break;
        case '/admin/reports/summary': result=await reports!.summary(p,parse(rangeQuerySchema,request.query));break;
        case '/admin/export': {
          const file=await reports!.export(p,parse(rangeQuerySchema,request.query),rid);
          response.setHeader('Content-Type','text/csv; charset=utf-8');response.setHeader('Content-Disposition','attachment; filename="'+file.filename+'"');response.send(file.csv);return;
        }
        case '/admin/employees/{employeeId}/timeline': result=await admin.timeline(p,id('employeeId'));break;
        case '/admin/employees/{employeeId}/attendance': result=await reports!.history(p,id('employeeId'),parse(employeeHistoryQuerySchema,request.query));break;
        case '/admin/employees/{employeeId}/corrections/preview': result=await admin.preview(p,id('employeeId'),parse(correctionPreviewRequestSchema,request.body));break;
        case '/admin/employees/{employeeId}/corrections/commit': result=await admin.commit(p,id('employeeId'),parse(correctionCommitSchema,request.body),rid);break;
        case '/admin/reviews': result=await admin.reviews(p,parse(reviewQuerySchema,request.query));break;
        case '/admin/reviews/{reviewId}': result=await admin.detail(p,id('reviewId'));break;
        case '/admin/reviews/{reviewId}/resolve': result=await admin.resolve(p,id('reviewId'),parse(reasonSchema,request.body).reason,rid);break;
        case '/admin/hardware-events/{eventId}/reject': result=await admin.reject(p,id('eventId'),parse(reasonSchema,request.body).reason,rid);break;
        case '/super/system-status':
          statusStage = 'readiness';
          await auth.database.checkReady();
          statusStage = 'measurement_authority';
          result = await admin.read(p, async (client, current) => {
            requireAdmin(current, true);
            const now = await serverNow(client);
            statusStage = 'database_size';
            const size = (await client.query<{ bytes: string }>('SELECT pg_database_size(current_database()) AS bytes')).rows[0]!;
            statusStage = 'operational_counts';
            const counts = (await client.query<{stale_terminals:string;stale_displays:string;open_reviews:string}>(
              "SELECT (SELECT count(*) FROM attendance_private.hw_devices WHERE status='ACTIVE' AND (last_seen IS NULL OR last_seen<$1::timestamptz-INTERVAL '10 minutes')) AS stale_terminals," +
              "(SELECT count(*) FROM attendance_private.displays WHERE status='ACTIVE' AND (last_seen IS NULL OR last_seen<$1::timestamptz-INTERVAL '10 minutes')) AS stale_displays," +
              "(SELECT count(*) FROM attendance_private.review_items WHERE status='OPEN') AS open_reviews", [now])).rows[0]!;
            statusStage = 'latest_scan';
            const latest = (await client.query("SELECT * FROM attendance_private.job_runs WHERE name='SCAN_STALE_SESSIONS' ORDER BY started_at DESC LIMIT 1")).rows[0];
            return {server_time:now.toISOString(),database_ready:true,db_used_bytes:Number(size.bytes),storage_used_bytes:null,last_verified_backup_at:null,last_restore_test_at:null,stale_terminals:Number(counts.stale_terminals),stale_displays:Number(counts.stale_displays),open_reviews:Number(counts.open_reviews),archive_status:archiveAvailable?'AVAILABLE':'NOT_CONFIGURED',latest_stale_scan:latest?jobView(latest):null,warnings:['Object storage usage is unavailable.',...(!archiveAvailable?['Dropbox archives are not configured.']:[]),'No backup or isolated restore evidence is available.']};
          });
          break;
        case '/jobs/scan-stale-sessions': {
          const runId=parse(jobRequestSchema,request.body).run_id;
          // Revalidate browser authority inside the transaction before protected work.
          if (!job) result=await jobs!.scan(runId,p);
          else result=await jobs!.scan(runId);
          break;
        }
        default: throw new Error('Missing P05/P06 contract handler');
      }
      response.json({data:operation.response!.parse(result),request_id:rid});
    } catch (error) {
      if (statusStage && !(error instanceof HttpError && error.status < 500)) {
        logger.warn({ err: error, stage: statusStage, request_id: response.locals.requestId }, 'system_status_failed');
      }
      next(error instanceof DatabaseUnavailableError?new HttpError(503,'DEPENDENCY_UNAVAILABLE','The database is not ready.',true):error);
    }
  });
  return router;
}
