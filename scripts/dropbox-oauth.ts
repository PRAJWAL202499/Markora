import 'dotenv/config';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ArchiveError } from '../apps/api/src/modules/archives/dropbox.js';
import { prepareDropboxCredentialFile,startDropboxOAuth } from './dropbox-oauth-flow.js';

async function main() {
  if(!process.stdin.isTTY || !process.stdout.isTTY)throw new ArchiveError('DROPBOX_PRIVATE_TERMINAL_REQUIRED');
  const {values}=parseArgs({options:{output:{type:'string'}}});
  const appKey=process.env.DROPBOX_APP_KEY,appSecret=process.env.DROPBOX_APP_SECRET;
  if(!appKey || !appSecret || [appKey,appSecret].some(v=>v.length>4096 || /[\r\n\0]/.test(v)))throw new ArchiveError('DROPBOX_APP_CONFIGURATION_REQUIRED');
  if(!values.output)throw new ArchiveError('DROPBOX_PRIVATE_OUTPUT_REQUIRED');
  // Initial onboarding deliberately does not load API config: a refresh token
  // does not yet exist and partial Dropbox runtime configuration is rejected.
  const output=await prepareDropboxCredentialFile(fileURLToPath(new URL('../',import.meta.url)),values.output);
  try {
    const flow=await startDropboxOAuth({appKey,appSecret});
    try {
      process.stdout.write('Markora private Dropbox authorization (expires in five minutes):\n'+flow.authorizationUrl+'\n');
      await output.save(await flow.result);
      process.stdout.write('Refresh credential saved privately to '+output.path+'. Transfer it to server-side provider secrets using the operations runbook.\n');
    } finally {flow.close();}
  } finally {await output.close();}
}
main().catch(error=>{process.stderr.write('Markora Dropbox onboarding failed: '+(error instanceof ArchiveError?error.code:'PRIVATE_OPERATOR_FAILED')+'. No credentials are printed.\n');process.exitCode=1;});
