import express from 'express';
import { z } from 'zod';
import { p07Operations,emptyQuerySchema,uuidSchema,archiveQuerySchema,archiveJobRequestSchema,retentionJobRequestSchema } from '@markora/contracts';
import type { Database } from '../db/database.js';
import { DatabaseUnavailableError } from '../db/database.js';
import { HttpError } from '../http/errors.js';
import { equalHash,hashToken } from '../security/crypto.js';
import type { AuthService } from './auth/service.js';
import { requireAdmin } from './auth/identity.js';
import { ArchiveService } from './archives/service.js';
import { RetentionService } from './archives/retention.js';
import { ArchiveError,DropboxClient,type ArchiveStore } from './archives/dropbox.js';

export type P07Dependencies = { archiveStore?:ArchiveStore;retentionDatabase?:Database };
function parse<T extends z.ZodType>(schema:T,value:unknown):z.infer<T> {
  const result=schema.safeParse(value);
  if(!result.success)throw new HttpError(400,'VALIDATION_ERROR','Check the request fields and try again.');
  return result.data;
}
export function p07Router(auth:AuthService|undefined,dependencies:P07Dependencies={}) {
  const router=express.Router({caseSensitive:true,strict:true});
  const store=dependencies.archiveStore ?? (auth?.config.dropbox?new DropboxClient(auth.config.dropbox):undefined);
  const archives=auth?new ArchiveService(auth,store):undefined;
  const retention=archives?new RetentionService(archives,dependencies.retentionDatabase):undefined;
  for(const operation of p07Operations)router[operation.method](operation.path.replace(/\{([A-Za-z]+)\}/g,':$1'),async(request,response,next)=>{
    try {
      if(!auth || !archives)throw new HttpError(503,'DEPENDENCY_UNAVAILABLE','Markora archive administration is not configured.',true);
      parse(operation.query ?? emptyQuerySchema,request.query);
      if(request.method==='GET' && request.rawBody?.length)throw new HttpError(400,'VALIDATION_ERROR','This endpoint requires an empty body.');
      const authorization=request.get('Authorization'),isJob=operation.path.startsWith('/jobs/') && authorization?.startsWith('Job ');
      if(isJob) {
        const token=authorization!.slice(4);
        if(!auth.config.jobToken || !/^[A-Za-z0-9_-]{43}$/.test(token) || !equalHash(hashToken(token),hashToken(auth.config.jobToken)))throw new HttpError(401,'AUTH_REQUIRED','A configured job credential is required.');
      } else {
        if(!authorization?.startsWith('Bearer ') || authorization.length>3000)throw new HttpError(401,'AUTH_REQUIRED','Sign in to continue.');
        request.principal=await auth.authorize(authorization.slice(7));requireAdmin(request.principal,operation.path.startsWith('/jobs/'));
        if(request.method!=='GET'){auth.validateOrigin(request.get('Origin'));auth.validateCsrf(request.principal.session,request.get('X-CSRF-Token'));}
      }
      let result:unknown;
      switch(operation.path) {
        case '/admin/archives':result=await archives.list(request.principal!,parse(archiveQuerySchema,request.query));break;
        case '/admin/archives/{archiveId}/download':{
          const file=await archives.download(request.principal!,parse(uuidSchema,request.params.archiveId),response.locals.requestId);
          response.setHeader('Content-Type','text/csv; charset=utf-8');response.setHeader('Content-Disposition','attachment; filename="'+file.filename+'"');response.setHeader('Cache-Control','no-store');response.send(file.bytes);return;
        }
        case '/jobs/archive-attendance':result=await archives.run(parse(archiveJobRequestSchema,request.body),request.principal);break;
        case '/jobs/apply-retention':result=await retention!.run(parse(retentionJobRequestSchema,request.body),request.principal);break;
        default:throw new Error('Missing P07 contract handler');
      }
      response.json({data:operation.response!.parse(result),request_id:response.locals.requestId});
    } catch(error) {
      next(error instanceof DatabaseUnavailableError?new HttpError(503,'DEPENDENCY_UNAVAILABLE','The database is not ready.',true):error instanceof ArchiveError?new HttpError(503,error.code,'The private archive job could not complete. Its run record can be retried.',true):error);
    }
  });
  return router;
}
