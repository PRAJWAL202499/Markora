// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createServer } from 'node:net';
import { spawn,type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { cleanup,configure,fireEvent,render,screen,waitFor,within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi } from 'vitest';
import { App } from '../../apps/web/src/App.js';
import { BrowserApi,ApiError } from '../../apps/web/src/lib/api.js';
import { p07Fixture,type P07Fixture } from './p07-fixture.js';
import { TEST_ORIGIN,TEST_PASSWORD } from './p02-fixture.js';

const wireFetch=globalThis.fetch;
configure({getElementError:message=>new Error((message ?? 'UI assertion failed').split('\n')[0])});
let f:P07Fixture,worker:ChildProcess,apiBase:string;
const originalCreate=Object.getOwnPropertyDescriptor(URL,'createObjectURL'),originalRevoke=Object.getOwnPropertyDescriptor(URL,'revokeObjectURL');
function control(command:{kind:string;fault?:string|null;available?:boolean}) {
  return new Promise<void>((resolve,reject)=>{
    const id=randomUUID(),timer=setTimeout(()=>{worker.off('message',receive);reject(new Error('P07 test worker control timed out'));},5000);
    function receive(message:unknown){if(message && typeof message==='object' && 'id' in message && message.id===id){clearTimeout(timer);worker.off('message',receive);resolve();}}
    worker.on('message',receive);worker.send({...command,id});
  });
}
beforeAll(async()=>{
  const probe=createServer();await new Promise<void>(resolve=>probe.listen(0,'127.0.0.1',resolve));const address=probe.address();if(!address || typeof address==='string')throw new Error('No disposable test port');const port=address.port;await new Promise<void>(resolve=>probe.close(()=>resolve()));apiBase='http://127.0.0.1:'+port;
  worker=spawn(process.execPath,['--import','tsx','tests/integration/p07-api-worker.ts'],{windowsHide:true,stdio:['ignore','ignore','pipe','ipc'],env:{...process.env,PORT:String(port),LOG_LEVEL:'silent'}});worker.stderr?.on('data',()=>undefined);
  let ready=false;for(let i=0;i<100;i++){try{if((await wireFetch(apiBase+'/api/v1/health/live')).status===200){ready=true;break;}}catch{/* Starting. */}if(worker.exitCode!==null)break;await delay(100);}
  if(!ready)throw new Error('Disposable P07 API did not start');f=await p07Fixture(apiBase);
});
beforeEach(async()=>{await f.setup();await control({kind:'reset'});});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();if(originalCreate)Object.defineProperty(URL,'createObjectURL',originalCreate);else Reflect.deleteProperty(URL,'createObjectURL');if(originalRevoke)Object.defineProperty(URL,'revokeObjectURL',originalRevoke);else Reflect.deleteProperty(URL,'revokeObjectURL');});
afterAll(async()=>{await f?.close();if(worker?.exitCode===null){const exit=once(worker,'exit');worker.send({id:randomUUID(),kind:'shutdown'});await exit;}});
async function browser(account?:{login:string;codes:string[]}) {
  let cookie='';
  const fetcher:typeof fetch=async(input,init)=>{const path=String(input),headers=new Headers(init?.headers);headers.set('Origin',TEST_ORIGIN);if(cookie && path.startsWith('/api/v1/auth/'))headers.set('Cookie',cookie);const response=await wireFetch(apiBase+path,{...init,headers});const cookies=response.headers.getSetCookie();if(cookies.length)cookie=cookies[0]!.split(';')[0]!;return new Response(response.status===204?null:await response.text(),{status:response.status,headers:response.headers});};
  vi.stubGlobal('fetch',fetcher);const client=new BrowserApi(fetcher),admin=account ?? {login:'fixture.super',codes:(await f.f.superAdmin()).codes};await client.login(admin.login,TEST_PASSWORD,{recovery_code:admin.codes[0]!});return client;
}
function mount(client:BrowserApi){return render(<MemoryRouter initialEntries={['/admin/archives']}><App client={client}/></MemoryRouter>);}
async function archive(){return f.call('post','/jobs/archive-attendance',(await f.f.superAdmin()).session,{run_id:randomUUID(),max_dates:100}).expect(200);}
function downloadCapture() {
  const blobs:Blob[]=[],names:string[]=[];vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){names.push(this.download);});
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn((blob:Blob)=>{blobs.push(blob);return 'blob:synthetic-p07-download';})});Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()});return {blobs,names};
}
describe('P07 real React/HTTP/PostgreSQL archive journeys with mocked Dropbox',()=>{
  it('shows unconfigured and empty listings using the authorized API',async()=>{
    await control({kind:'available',available:false});mount(await browser());await screen.findByRole('heading',{name:'Archives not configured'});expect(screen.getByText(/Live attendance remains available/)).toBeInTheDocument();
    await control({kind:'available',available:true});fireEvent.click(screen.getByRole('button',{name:'Refresh archives'}));await screen.findByRole('heading',{name:'No archived dates'});expect(screen.getByText(/does not establish employee absence/)).toBeInTheDocument();
  });
  it('shows loading and retries a failed listing without losing the selected outlet',async()=>{
    const client=await browser(),original=client.request.bind(client);let release!:()=>void,failed=false;const gate=new Promise<void>(resolve=>{release=resolve;});
    vi.spyOn(client,'request').mockImplementation(async(path,...rest)=>{if(path.startsWith('/admin/archives?')){await gate;if(!failed){failed=true;throw new ApiError(503,'DEPENDENCY_UNAVAILABLE','Temporary archive listing failure.');}}return original(path,...rest);});
    mount(client);await screen.findByText('Loading historical archives…');release();await screen.findByText('Temporary archive listing failure.');expect(screen.getByLabelText('Outlet')).toHaveValue(f.t.outletId);fireEvent.click(screen.getByRole('button',{name:'Try again'}));await screen.findByRole('heading',{name:'No archived dates'});
  });
  it('shows permission denial for a cross-outlet API response',async()=>{
    const superAdmin=(await f.f.superAdmin()).session,other=await f.f.outlet(superAdmin),admin=await f.f.outletAdmin(superAdmin,f.t.outletId),client=await browser({login:'admin.'+admin.id.slice(0,8),codes:admin.codes}),original=client.request.bind(client);
    vi.spyOn(client,'request').mockImplementation((path,...rest)=>original(path.startsWith('/admin/archives?')?path.replace(f.t.outletId,other):path,...rest));mount(client);await screen.findByRole('heading',{name:'Access unavailable'});expect(screen.queryByRole('button',{name:'Download CSV'})).not.toBeInTheDocument();
  });
  it('returns to Markora login when the browser session expires',async()=>{
    const client=await browser();await f.f.migrator.query('UPDATE attendance_private.auth_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',[client.snapshot().user!.id]);mount(client);await screen.findByRole('heading',{name:'Sign in to Markora'});expect(screen.getByText('Your session expired. Sign in again.')).toBeInTheDocument();
  });
  it('downloads verified exact CSV bytes, disables controls while checking and records a safe filename',async()=>{
    const session=await f.expired();await archive();const {blobs,names}=downloadCapture();mount(await browser());await screen.findByRole('heading',{name:'Daily archive files'});await control({kind:'hold-downloads'});
    fireEvent.click(screen.getByRole('button',{name:'Download CSV'}));expect(await screen.findByRole('button',{name:'Verifying file…'})).toBeDisabled();await control({kind:'release-downloads'});await screen.findByText('Daily archive downloaded.');await waitFor(()=>expect(blobs).toHaveLength(1));
    const manifest=await f.manifest(session.date);expect(names).toEqual(['attendance_'+(await f.archives.outlet(f.f.migrator,f.t.outletId)).code+'_'+session.date+'.csv']);expect(await blobs[0]!.text()).toContain(session.inId);expect(await blobs[0]!.text()).toContain('markora.attendance.csv.v1');expect((await f.f.migrator.query("SELECT count(*) FROM attendance_private.audit_log WHERE action='ARCHIVE_DOWNLOADED' AND target_id=$1",[manifest.id])).rows[0].count).toBe('1');
  });
  it('shows a failed verification and downloads after the file is re-verified and refreshed',async()=>{
    await f.expired();await archive();const capture=downloadCapture();mount(await browser());await screen.findByRole('heading',{name:'Daily archive files'});await control({kind:'fault',fault:'checksum'});fireEvent.click(screen.getByRole('button',{name:'Download CSV'}));await screen.findByText(/current verified archive is unavailable/);expect(capture.blobs).toHaveLength(0);
    await control({kind:'fault',fault:null});await f.f.migrator.query('UPDATE attendance_private.archive_manifests SET next_retry_at=NULL');await archive();fireEvent.click(screen.getByRole('button',{name:'Refresh archives'}));await screen.findByRole('button',{name:'Download CSV'});fireEvent.click(screen.getByRole('button',{name:'Download CSV'}));await screen.findByText('Daily archive downloaded.');expect(capture.blobs).toHaveLength(1);
  });
  it('distinguishes CSV-only history and live retention exceptions and disables dirty archives',async()=>{
    const older=await f.expired(14),later=await f.seed(new Date(older.start.getTime()+2*86400000),new Date(older.end!.getTime()+2*86400000),undefined,undefined,false),admin=(await f.f.superAdmin()).session,other=await f.f.employee(admin,f.t.outletId);await f.f.migrator.query("UPDATE attendance_private.outlet_memberships SET valid_from='2026-01-01' WHERE user_id=$1",[other.id]);await f.seed(later.start,null,other.id);await archive();
    await f.call('post','/jobs/apply-retention',admin,{run_id:randomUUID(),dry_run:false,batch_size:500,max_dates:100}).expect(200);mount(await browser());await screen.findByRole('heading',{name:'Daily archive files'});expect(screen.getByText('CSV-only history')).toBeInTheDocument();expect(screen.getByText('Live retention exception')).toBeInTheDocument();expect(screen.getAllByText('Retention blocked').length).toBeGreaterThan(0);expect(screen.getByText(/These CSVs are separate from encrypted database backups/)).toBeInTheDocument();
    const row=await f.manifest(older.date);await f.f.migrator.query("UPDATE attendance_private.archive_manifests SET status='PENDING',dirty=true WHERE id=$1",[row.id]);fireEvent.click(screen.getByRole('button',{name:'Refresh archives'}));await screen.findByText('Dirty · PENDING');expect(within(screen.getByText(older.date).closest('tr')!).getByRole('button',{name:'Download CSV'})).toBeDisabled();
  });
  it('filters by local business dates through the strict list endpoint',async()=>{
    const session=await f.expired();await archive();mount(await browser());await screen.findByRole('heading',{name:'Daily archive files'});fireEvent.change(screen.getByLabelText('Archive from'),{target:{value:session.date}});fireEvent.change(screen.getByLabelText('Archive to'),{target:{value:session.date}});await screen.findByRole('heading',{name:'Daily archive files'});expect(screen.getByText(session.date)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Archive from'),{target:{value:new Date(Date.parse(session.date)+86400000).toISOString().slice(0,10)}});await screen.findByText('Choose an ordered local-date range.');
  });
});
