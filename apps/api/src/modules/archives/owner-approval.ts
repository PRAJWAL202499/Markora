import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { uuidSchema } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { audit } from '../../security/audit.js';

async function operator(client:PoolClient) {
  if((await client.query<{role:string}>('SELECT current_user AS role')).rows[0]!.role!=='markora_migrator')throw new HttpError(403,'MIGRATION_OPERATOR_REQUIRED','Use the private migration operator connection.');
}
export async function issueRetentionApproval(client:PoolClient,input:{runId:string;owner:string;reason:string;maxRows:number;minutes:number}) {
  uuidSchema.parse(input.runId);
  if(input.owner.trim().length<3 || input.owner.length>200 || input.reason.trim().length<10 || input.reason.length>1000 || !Number.isInteger(input.maxRows) || input.maxRows<1 || input.maxRows>5000 || !Number.isInteger(input.minutes) || input.minutes<1 || input.minutes>60)throw new HttpError(400,'VALIDATION_ERROR','Provide an owner, reason, row cap and expiry of at most one hour.');
  await operator(client);await client.query('BEGIN');
  try {
    const row=(await client.query<{id:string;run_id:string;max_rows:number;expires_at:Date}>("WITH instant AS (SELECT clock_timestamp() AS now) INSERT INTO attendance_private.retention_owner_approvals(id,run_id,owner_name,reason,max_rows,created_at,expires_at) SELECT $1,$2,$3,$4,$5,now,now+($6::int*INTERVAL '1 minute') FROM instant RETURNING id,run_id,max_rows,expires_at",[randomUUID(),input.runId,input.owner.trim(),input.reason.trim(),input.maxRows,input.minutes])).rows[0]!;
    await audit(client,{actorType:'SYSTEM',action:'RETENTION_OWNER_APPROVED',targetId:row.id,requestId:input.runId,metadata:{run_id:input.runId,max_rows:input.maxRows,expires_at:row.expires_at.toISOString()}});
    await client.query('COMMIT');return row;
  } catch(error) {await client.query('ROLLBACK');throw error;}
}
export async function revokeRetentionApproval(client:PoolClient,id:string) {
  uuidSchema.parse(id);await operator(client);await client.query('BEGIN');
  try {
    const row=(await client.query<{run_id:string}>('UPDATE attendance_private.retention_owner_approvals SET revoked_at=clock_timestamp() WHERE id=$1 AND used_at IS NULL AND revoked_at IS NULL RETURNING run_id',[id])).rows[0];
    if(!row)throw new HttpError(409,'OWNER_APPROVAL_UNAVAILABLE','The approval is absent, revoked or already used.');
    await audit(client,{actorType:'SYSTEM',action:'RETENTION_OWNER_APPROVAL_REVOKED',targetId:id,requestId:row.run_id,metadata:{run_id:row.run_id}});
    await client.query('COMMIT');
  } catch(error) {await client.query('ROLLBACK');throw error;}
}
