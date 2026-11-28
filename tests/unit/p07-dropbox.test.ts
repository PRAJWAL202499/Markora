import { describe,expect,it } from 'vitest';
import { beginDropboxOAuth,exchangeDropboxCode,archivePath,verifyFile,verifyDownload,sha256,DropboxClient } from '../../apps/api/src/modules/archives/dropbox.js';
import { ARCHIVE_SCHEMA_VERSION,makeRecord,parseArchive,serializeArchive } from '../../apps/api/src/modules/archives/csv.js';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { activeOpenApi,archiveQuerySchema,retentionJobRequestSchema } from '@markora/contracts';
import { MockDropbox,MOCK_DROPBOX_CONFIG } from '../p07-dropbox-mock.js';
const outlet={id:'11111111-1111-4111-8111-111111111111',code:'AA',name:'Synthetic outlet',timezone:'Asia/Kolkata'};
const day={date:'2026-11-01',start:new Date('2026-10-31T18:30:00Z'),end:new Date('2026-11-01T18:30:00Z'),purge_not_before:new Date('2026-11-08T18:30:00Z')};
const path=archivePath('',outlet.code,day.date);
describe('P07 private Dropbox protocol and deterministic schema',()=>{
  it('requests offline minimum scopes, PKCE and validates OAuth state before exchanging a code',async()=>{
    const flow=beginDropboxOAuth('synthetic-app','http://127.0.0.1:53682/dropbox/callback'),url=new URL(flow.url),mock=new MockDropbox();
    expect(url.searchParams.get('token_access_type')).toBe('offline');expect(url.searchParams.get('scope')!.split(' ').sort()).toEqual(['files.content.read','files.content.write','files.metadata.read']);expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    await expect(exchangeDropboxCode('synthetic-app','synthetic-secret',flow,'synthetic-code','wrong-state',mock.fetch)).rejects.toMatchObject({code:'DROPBOX_OAUTH_STATE_INVALID'});expect(mock.calls).toHaveLength(0);
    expect(await exchangeDropboxCode('synthetic-app','synthetic-secret',flow,'synthetic-code',flow.state,mock.fetch)).toBe('synthetic-offline-token');
  });
  it('refreshes once for concurrent reads and refreshes again after a rejected access token',async()=>{
    const mock=new MockDropbox(),client=mock.client();await Promise.all([client.metadata(path),client.metadata(path)]);expect(mock.refreshes).toBe(1);
    let denied=false;const fetcher:typeof fetch=async(input,init)=>{if(String(input).endsWith('/get_metadata') && !denied){denied=true;return new Response('{}',{status:401});}return mock.fetch(input,init);};
    await new DropboxClient(MOCK_DROPBOX_CONFIG,fetcher).metadata(path);expect(mock.refreshes).toBe(3);
  });
  it('does not forward refresh failure text or credentials',async()=>{const mock=new MockDropbox();mock.fault='refresh';await expect(mock.client().metadata(path)).rejects.toMatchObject({code:'DROPBOX_UNAVAILABLE'});});
  it('cancels Dropbox requests when the shared invocation budget expires',async()=>{
    const controller=new AbortController();let arrived!:()=>void;const ready=new Promise<void>(resolve=>{arrived=resolve;});
    const fetcher:typeof fetch=async(_input,init)=>new Promise((_resolve,reject)=>{arrived();init!.signal!.addEventListener('abort',()=>reject(new Error('Private transport aborted')),{once:true});});
    const request=new DropboxClient(MOCK_DROPBOX_CONFIG,fetcher).metadata(path,controller.signal);await ready;controller.abort();await expect(request).rejects.toMatchObject({code:'JOB_TIME_BUDGET'});
  });
  it('uploads privately with add/update revisions and verifies exact downloaded bytes',async()=>{
    const mock=new MockDropbox(),client=mock.client(),bytes=Buffer.from('synthetic');const file=await client.upload(path,bytes);verifyFile(file,{path,size:bytes.length});verifyDownload(await client.download(file),file,sha256(bytes));
    await expect(client.upload(path,Buffer.from('changed'))).rejects.toMatchObject({code:'DROPBOX_CONFLICT'});
    const updated=await client.upload(path,Buffer.from('changed'),file.rev);expect(updated.rev).not.toBe(file.rev);expect(mock.calls.every(u=>u.startsWith('https://api.dropboxapi.com/') || u.startsWith('https://content.dropboxapi.com/'))).toBe(true);expect(mock.calls.join()).not.toMatch(/sharing|create_shared_link/);
  });
  it('downloads the pinned historical revision after an update using the supported revision path',async()=>{
    const mock=new MockDropbox();let argument:unknown;
    const fetcher:typeof fetch=async(input,init)=>{if(String(input).endsWith('/download'))argument=JSON.parse(new Headers(init?.headers).get('Dropbox-API-Arg')!);return mock.fetch(input,init);};
    const client=new DropboxClient(MOCK_DROPBOX_CONFIG,fetcher),bytes=Buffer.from('original synthetic revision'),original=await client.upload(path,bytes);
    const updated=await client.upload(path,Buffer.from('new synthetic revision'),original.rev);expect(updated.rev).not.toBe(original.rev);
    const downloaded=await client.download(original);expect(argument).toEqual({path:'rev:'+original.rev});verifyDownload(downloaded,original,sha256(bytes));expect(downloaded.bytes.equals(bytes)).toBe(true);
  });
  it.each(['upload','rate'])('records %s failures without treating upload as verification',async fault=>{const mock=new MockDropbox();mock.fault=fault;await expect(mock.client().upload(path,Buffer.from('x'))).rejects.toMatchObject({code:fault==='rate'?'DROPBOX_RATE_LIMITED':'DROPBOX_UNAVAILABLE',...(fault==='rate'?{retryAfterSeconds:17}:{})});});
  it.each(['path','revision','size'])('rejects a %s metadata mismatch',async fault=>{const mock=new MockDropbox(),client=mock.client(),file=await client.upload(path,Buffer.from('x'));mock.fault=fault;const actual=(await client.metadata(path))!;expect(()=>verifyFile(actual,{path,size:file.size,id:file.id,rev:file.rev})).toThrow();});
  it('rejects checksum and downloaded revision mismatches',async()=>{const mock=new MockDropbox(),client=mock.client(),bytes=Buffer.from('x'),file=await client.upload(path,bytes);for(const fault of ['checksum','download-revision']){mock.fault=fault;const downloaded=await client.download(file);expect(()=>verifyDownload(downloaded,file,sha256(bytes))).toThrow();}});
  it('produces identical schema bytes for identical source in different input order',()=>{const records=[makeRecord({record_type:'EVENT',record_id:'b',source:'HW',status:'PENDING'}),makeRecord({record_type:'EVENT',record_id:'a',source:'APP',status:'ACCEPTED'})],a=serializeArchive(outlet,day,records),b=serializeArchive(outlet,day,records.reverse());expect(a.bytes.equals(b.bytes)).toBe(true);expect(a.sha256).toBe(sha256(a.bytes));expect(a.bytes.toString()).toContain(ARCHIVE_SCHEMA_VERSION);expect(serializeArchive(outlet,day,parseArchive(a.bytes,outlet,day)).bytes.equals(a.bytes)).toBe(true);});
  it.each(['=','+','-','@','\t','\r',"'="])('round trips formula protection for prefix %j without losing original text',prefix=>{const record=makeRecord({record_type:'EVENT',record_id:'a',employee_name:prefix+'a,"\r\nb'}),file=serializeArchive(outlet,day,[record]);expect(parseArchive(file.bytes,outlet,day)[0]!.values.employee_name).toBe(record.values.employee_name);});
  it('keeps incomplete OUT empty and uses stable day-end generation information',()=>{const file=serializeArchive(outlet,day,[makeRecord({record_type:'SESSION',record_id:'open',status:'INCOMPLETE',ends_at_utc:null})]);const row=parseArchive(file.bytes,outlet,day)[0]!;expect(row.values.ends_at_utc).toBe('');expect(file.bytes.toString()).toContain(day.end.toISOString());});
  it('validates private roots/credential combinations and isolates retention connections',()=>{
    expect(loadConfig({}).dropbox).toBeUndefined();for(const root of ['https://example.invalid','/../private','/a//b','/a\r\nb'])expect(()=>loadConfig({DROPBOX_ROOT_PATH:root})).toThrow('DROPBOX_ROOT_PATH');expect(()=>loadConfig({DROPBOX_APP_KEY:'never-log-secret'})).toThrow('DROPBOX_REFRESH_TOKEN');expect(()=>loadConfig({NODE_ENV:'test',DATABASE_MODE:'test',RETENTION_DATABASE_URL:'postgresql://markora_runtime:synthetic@127.0.0.1:5432/markora_test_x'})).toThrow('RETENTION_DATABASE_URL');
    expect(archivePath('/Private','AA','2026-11-01')).toBe('/Private/AttendanceArchive/AA/2026/11/attendance_AA_2026-11-01.csv');expect(()=>archivePath('','../bad',day.date)).toThrow();
  });
  it('publishes only UUID downloads and strict safe job controls with dry-run default',()=>{
    expect(archiveQuerySchema.safeParse({outlet_id:outlet.id,path:'/private'}).success).toBe(false);expect(retentionJobRequestSchema.parse({run_id:outlet.id}).dry_run).toBe(true);const spec=activeOpenApi();expect(spec.paths['/admin/archives/{archiveId}/download']!.get).toHaveProperty('responses.200.content.text/csv');expect(spec.paths['/jobs/apply-retention']!.post).toHaveProperty('security',[{JobBearer:[]},{UserBearer:[]}]);
  });
});
