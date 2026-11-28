import 'dotenv/config';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { ConfigurationError,loadConfig,validateDatabaseUrl } from '../apps/api/src/config/env.js';
import { issueRetentionApproval,revokeRetentionApproval } from '../apps/api/src/modules/archives/owner-approval.js';

async function main() {
  if(!process.stdin.isTTY || !process.stdout.isTTY)throw new Error('Private operator terminal required');
  const {positionals,values}=parseArgs({allowPositionals:true,options:{'run-id':{type:'string'},owner:{type:'string'},reason:{type:'string'},'max-rows':{type:'string'},'expires-minutes':{type:'string'},id:{type:'string'},'authorize-owner':{type:'boolean',default:false}}});
  if(!values['authorize-owner'])throw new Error('Independent owner authorization required');
  const config=loadConfig();if(!process.env.MIGRATION_DATABASE_URL)throw new ConfigurationError(['MIGRATION_DATABASE_URL']);
  const pool=new pg.Pool({connectionString:validateDatabaseUrl(process.env.MIGRATION_DATABASE_URL,'migration',config.databaseMode),max:1,ssl:{rejectUnauthorized:true,...(config.databaseCa?{ca:config.databaseCa}:{})},connectionTimeoutMillis:3000,application_name:'markora-retention-owner-operator'});
  try {
    const client=await pool.connect();
    try {
      if(positionals[0]==='issue') {
        const row=await issueRetentionApproval(client,{runId:values['run-id'] ?? '',owner:values.owner ?? '',reason:values.reason ?? '',maxRows:Number(values['max-rows']),minutes:Number(values['expires-minutes'])});
        process.stdout.write(JSON.stringify({owner_approval_id:row.id,run_id:row.run_id,max_rows:row.max_rows,expires_at:row.expires_at.toISOString()})+'\n');
      } else if(positionals[0]==='revoke') {
        await revokeRetentionApproval(client,values.id ?? '');process.stdout.write('Markora retention owner approval revoked.\n');
      } else throw new Error('Choose issue or revoke');
    } finally {client.release();}
  } finally {await pool.end();}
}
main().catch(error=>{process.stderr.write(error instanceof ConfigurationError?error.message+'\n':'Markora retention approval failed. Check private operator access, explicit owner authorization and arguments in the runbook.\n');process.exitCode=1;});
