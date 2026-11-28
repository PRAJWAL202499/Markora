import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdir,lstat,open,realpath } from 'node:fs/promises';
import { dirname,relative,resolve,sep } from 'node:path';
import { promisify } from 'node:util';
import { ArchiveError,beginDropboxOAuth,exchangeDropboxCode } from '../apps/api/src/modules/archives/dropbox.js';

// This listener is operator tooling, never part of the deployed Express app.
export async function startDropboxOAuth(input:{appKey:string;appSecret:string;port?:number;timeoutMs?:number;fetcher?:typeof fetch}) {
  let consumed=false,settled=false;
  let accept!:(token:string)=>void,reject!:(error:ArchiveError)=>void;
  const result=new Promise<string>((yes,no)=>{accept=yes;reject=no;});
  void result.catch(()=>undefined);
  const finish=(error:ArchiveError|null,token?:string)=>{
    if(settled)return;settled=true;clearTimeout(timer);server.close();server.closeIdleConnections();
    if(error)reject(error);else accept(token!);
  };
  const server=createServer((request,response)=>{
    response.setHeader('Content-Type','text/plain; charset=utf-8');response.setHeader('Cache-Control','no-store');
    response.setHeader('Referrer-Policy','no-referrer');response.setHeader('X-Content-Type-Options','nosniff');
    const send=(status:number,message:string)=>{response.statusCode=status;response.end('Markora: '+message);};
    void (async()=>{
      if(request.method!=='GET' || !request.url || request.url.length>4096 || request.headers.host!==new URL(flow.redirectUri).host){send(400,'Invalid callback.');return;}
      const url=new URL(request.url,flow.redirectUri);
      if(url.pathname!=='/dropbox/callback'){send(404,'Callback not found.');return;}
      if(consumed){send(409,'This authorization callback was already used.');return;}
      const states=url.searchParams.getAll('state'),codes=url.searchParams.getAll('code');
      if(states.length!==1 || states[0]!==flow.state){send(400,'Invalid authorization state.');return;}
      if(url.searchParams.has('error')){consumed=true;send(400,'Authorization was declined.');finish(new ArchiveError('DROPBOX_OAUTH_DENIED'));return;}
      if(codes.length!==1 || !codes[0] || codes[0].length>2048){send(400,'Invalid authorization code.');return;}
      consumed=true;
      try {
        const token=await exchangeDropboxCode(input.appKey,input.appSecret,flow,codes[0],states[0]!,input.fetcher);
        send(200,'Dropbox authorization completed. Close this tab and return to the private operator terminal.');finish(null,token);
      } catch(error) {send(502,'Authorization could not complete. Restart the private operator command.');finish(error instanceof ArchiveError?error:new ArchiveError('DROPBOX_OAUTH_FAILED'));}
    })().catch(()=>{send(400,'Invalid callback.');});
  });
  await new Promise<void>((yes,no)=>{server.once('error',no);server.listen(input.port ?? 53682,'127.0.0.1',()=>{server.removeListener('error',no);yes();});});
  server.on('error',()=>finish(new ArchiveError('DROPBOX_OAUTH_LISTENER_FAILED')));
  const address=server.address();if(!address || typeof address==='string'){server.close();throw new ArchiveError('DROPBOX_OAUTH_LISTENER_FAILED');}
  const flow=beginDropboxOAuth(input.appKey,'http://127.0.0.1:'+address.port+'/dropbox/callback');
  const timer=setTimeout(()=>finish(new ArchiveError('DROPBOX_OAUTH_TIMEOUT')),input.timeoutMs ?? 300000);
  return {authorizationUrl:flow.url,result,close:()=>finish(new ArchiveError('DROPBOX_OAUTH_CANCELLED'))};
}

export async function prepareDropboxCredentialFile(workspace:string,output:string) {
  const canonical=await realpath(workspace),root=resolve(canonical,'.private'),target=resolve(canonical,output),parts=relative(root,target).split(sep);
  // A new, directly nested directory avoids overwrites and inherited/junction
  // paths. The entire .private/ tree is excluded from Git and deployments.
  if(parts.length!==2 || !/^[A-Za-z0-9_-]{1,80}$/.test(parts[0]!) || !/^[A-Za-z0-9_-]{1,80}\.env$/.test(parts[1]!))throw new ArchiveError('DROPBOX_PRIVATE_OUTPUT_REQUIRED');
  await mkdir(root,{recursive:true,mode:0o700});
  if((await lstat(root)).isSymbolicLink() || (await realpath(root)).toLowerCase()!==root.toLowerCase())throw new ArchiveError('DROPBOX_PRIVATE_OUTPUT_REQUIRED');
  const directory=dirname(target);await mkdir(directory,{mode:0o700});
  if(process.platform==='win32') {
    const run=promisify(execFile),identity=await run('whoami.exe',['/user','/fo','csv','/nh'],{windowsHide:true});
    const sid=identity.stdout.match(/S-1-\d+(?:-\d+)+/)?.[0];if(!sid)throw new ArchiveError('DROPBOX_PRIVATE_PERMISSIONS_FAILED');
    await run('icacls.exe',[directory,'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','*S-1-5-18:(OI)(CI)F'],{windowsHide:true});
  }
  const file=await open(target,'wx',0o600);
  return {path:target,async save(token:string){
    if(!/^[A-Za-z0-9._~-]{1,4096}$/.test(token))throw new ArchiveError('DROPBOX_REFRESH_TOKEN_INVALID');
    await file.writeFile('DROPBOX_REFRESH_TOKEN='+token+'\n','utf8');await file.sync();
  },close:()=>file.close()};
}
