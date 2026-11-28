// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createServer } from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../apps/web/src/App.js';
import { BrowserApi, ApiError } from '../../apps/web/src/lib/api.js';
import { p03Fixture, type P03Fixture } from './p03-fixture.js';
import { TEST_ORIGIN, TEST_PASSWORD, TEST_REASON } from './p02-fixture.js';
const wireFetch=globalThis.fetch;
const responseChecks: { path: string; status: number; code: string | null; durationMs: number; requestId: string | null }[] = [];
const statusFailures: { message: string; stage: string | undefined; code: string | undefined; type: string | undefined; requestId: string | undefined }[] = [];
configure({getElementError:message=>new Error((message ?? 'UI assertion failed').split('\n')[0])});
let t:P03Fixture,apiProcess:ChildProcess,apiBase:string;
beforeAll(async()=>{
  const probe=createServer();await new Promise<void>(resolve=>probe.listen(0,'127.0.0.1',resolve));const address=probe.address();if(!address || typeof address==='string')throw new Error('No test address');const port=address.port;await new Promise<void>(resolve=>probe.close(()=>resolve()));apiBase='http://127.0.0.1:'+port;
  apiProcess=spawn(process.execPath,['--import','tsx','apps/api/src/dev.ts'],{windowsHide:true,stdio:['ignore','pipe','ignore'],env:{...process.env,PORT:String(port),LOG_LEVEL:'warn'}});
  let pending = '';
  apiProcess.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (entry.msg !== 'system_status_failed' && entry.msg !== 'database_readiness_failed') continue;
        const safe = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{2,40}$/.test(value) ? value : undefined;
        statusFailures.push({ message: entry.msg, stage: safe(entry.stage), code: safe(entry.err?.code),
          type: safe(entry.err?.type), requestId: safe(entry.request_id) });
      } catch { /* Only structured, sanitized status diagnostics are retained. */ }
    }
  });
  let ready=false;
  for(let attempt=0;attempt<100;attempt++){try{if((await wireFetch(apiBase+'/api/v1/health/live')).status===200){ready=true;break;}}catch{/* Starting. */}if(apiProcess.exitCode!==null)break;await delay(100);}
  if(!ready)throw new Error('Disposable UI API did not start.');t=await p03Fixture(apiBase);
});
beforeEach(async()=>{responseChecks.length=0;statusFailures.length=0;await t.setup();await t.f.migrator.query("UPDATE attendance_private.outlet_memberships SET valid_from='2026-01-01' WHERE user_id=$1",[t.employee.id]);});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
afterAll(async()=>{await t?.f.close();if(apiProcess?.exitCode===null){const stopped=once(apiProcess,'exit');apiProcess.kill();await stopped;}});
async function browser() {
  let cookie='';
  const fetcher: typeof fetch = async (input, init) => {
    const path = String(input), headers = new Headers(init?.headers);
    headers.set('Origin', TEST_ORIGIN);
    if (cookie && path.startsWith('/api/v1/auth/')) headers.set('Cookie', cookie);
    const start = performance.now();
    const result = await wireFetch(apiBase + path, { ...init, headers });
    const cookies = result.headers.getSetCookie();
    if (cookies.length) cookie = cookies[0]!.split(';')[0]!;
    const text = result.status === 204 ? '' : await result.text();
    let code: string | null = null;
    try {
      const value = JSON.parse(text);
      if (typeof value.error?.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(value.error.code)) code = value.error.code;
    } catch { /* CSV or empty response. */ }
    const requestId = result.headers.get('x-request-id');
    responseChecks.push({ path: path.split('?')[0]!, status: result.status, code, durationMs: Math.round(performance.now() - start),
      requestId: requestId && /^[0-9a-f-]{36}$/.test(requestId) ? requestId : null });
    return new Response(result.status === 204 ? null : text, { status: result.status, headers: result.headers });
  };
  vi.stubGlobal('fetch',fetcher);const client=new BrowserApi(fetcher),admin=await t.f.superAdmin();await client.login('fixture.super',TEST_PASSWORD,{recovery_code:admin.codes[0]!});return client;
}
function mount(client:BrowserApi,path:string){return render(<MemoryRouter initialEntries={[path]}><App client={client}/></MemoryRouter>);}
function fill(label:string,value:string){fireEvent.change(screen.getByLabelText(label),{target:{value}});}
async function proposeIn(){await screen.findByRole('heading',{name:'Correct attendance'});fill('Intent','IN');fill('Reviewed effective time (UTC)','2026-11-18T04:00:00Z');fireEvent.click(screen.getByRole('button',{name:'Add proposed change'}));fill('Correction reason',TEST_REASON);fireEvent.click(screen.getByRole('button',{name:'Preview correction'}));await screen.findByRole('heading',{name:'Correction preview'});}
describe('P05/P06 real React/HTTP/PostgreSQL journeys',()=>{
  it('previews a complete timeline, requires acknowledgment and commits the confirmed state',async()=>{
    mount(await browser(),'/admin/employees/'+t.employee.id+'/corrections');await proposeIn();
    expect(screen.getByRole('heading',{name:'Before · OUT'})).toBeInTheDocument();expect(screen.getByRole('heading',{name:'After · IN'})).toBeInTheDocument();
    const confirm=screen.getByRole('button',{name:'Confirm and commit correction'});expect(confirm).toBeDisabled();fireEvent.click(screen.getByRole('checkbox'));expect(confirm).toBeEnabled();fireEvent.click(confirm);
    await screen.findByText('Correction committed. Current state: IN. Projection 1.');expect((await t.f.migrator.query('SELECT state FROM attendance_private.attendance_state WHERE employee_id=$1',[t.employee.id])).rows[0].state).toBe('IN');
  });
  it('disables stale commit controls and recovers with a fresh timeline while keeping intent',async()=>{
    mount(await browser(),'/admin/employees/'+t.employee.id+'/corrections');await proposeIn();
    const admin=(await t.f.superAdmin()).session,input={projection_version:0,reason:TEST_REASON,operations:[{kind:'ADD',intent:'IN',effective_at:'2026-11-18T05:00:00Z'}]};
    const p=(await t.f.call('post','/admin/employees/'+t.employee.id+'/corrections/preview',admin,input).expect(200)).body.data;
    await t.f.call('post','/admin/employees/'+t.employee.id+'/corrections/commit',admin,{...input,preview_token:p.preview_token,idempotency_key:crypto.randomUUID(),acknowledge_current_state_change:true}).expect(200);
    fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'Confirm and commit correction'}));await screen.findByRole('heading',{name:'Preview needs attention'});expect(screen.getByRole('button',{name:'Confirm and commit correction'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Reload timeline and preview again'}));await screen.findByRole('heading',{name:'Current timeline · IN'});expect(screen.getByText(/ADD IN 2026-11-18T04:00:00Z/)).toBeInTheDocument();
  });
  it('recovers a lost commit response through the identical receipt without duplicating attendance',async()=>{
    const client=await browser(),original=client.request.bind(client);let lost=false;
    vi.spyOn(client,'request').mockImplementation(async(path,...rest)=>{const result=await original(path,...rest);if(path.endsWith('/commit') && !lost){lost=true;throw new ApiError(0,'NETWORK_ERROR','The response was lost.');}return result;});
    mount(client,'/admin/employees/'+t.employee.id+'/corrections');await proposeIn();fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'Confirm and commit correction'}));await screen.findByRole('heading',{name:'Commit result is uncertain'});expect(screen.getByRole('button',{name:'Confirm and commit correction'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Check correction result'}));await screen.findByText('Correction committed. Current state: IN. Projection 1.');expect((await t.f.migrator.query('SELECT count(*) FROM attendance_private.correction_history')).rows[0].count).toBe('1');
  });
  it('shows hardware capture facts, confirms rejection and displays append-only history',async()=>{
    const h=t.hwEvent();await t.hardware('post','/hardware/events',{events:[h]}).expect(200);
    const r=(await t.f.migrator.query('SELECT id FROM attendance_private.review_items')).rows[0];mount(await browser(),'/admin/reviews/'+r.id);
    await screen.findByRole('heading',{name:'Original observation'});expect(screen.getByText(t.terminalId)).toBeInTheDocument();expect(screen.getByText('Sensor epoch')).toBeInTheDocument();expect(screen.getByText('Binding revision')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Reject observation'}));const dialog=within(await screen.findByRole('dialog'));fireEvent.change(dialog.getByLabelText('Reason'),{target:{value:TEST_REASON}});fireEvent.click(dialog.getByRole('button',{name:'Confirm'}));await screen.findByText('Observation rejected.');expect(await screen.findByText('REJECTED')).toBeInTheDocument();
    expect((await t.f.migrator.query('SELECT observation FROM attendance_private.hw_events')).rows[0].observation).toEqual(h);
  });
  it('uses real dashboard, empty review queue, month history, archive hook and measured super-admin status',async()=>{
    const client=await browser(),view=mount(client,'/admin');await screen.findByRole('heading',{name:'Attendance overview'});await screen.findByRole('heading',{name:'No matching attendance'});expect(screen.getByText('Currently IN')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link',{name:'Review queue'}));await screen.findByRole('heading',{name:'No matching reviews'});
    fireEvent.click(screen.getByRole('link',{name:'Historical archives'}));await screen.findByRole('heading',{name:'Archives not configured'});
    fireEvent.click(screen.getByRole('link',{name:'System status'}));
    try {await screen.findByText('Database storage',{}, {timeout:5000});}
    catch {throw new Error('System status UI failed; safe response and server checks '+JSON.stringify({
      responses: responseChecks.filter(item=>item.path.includes('health') || item.path.endsWith('system-status')), failures: statusFailures
    }));}
    expect(screen.getAllByText('Unverified')).toHaveLength(2);view.unmount();
    mount(client,'/admin/employees/'+t.employee.id);await screen.findByRole('heading',{name:'Monthly attendance history'});await screen.findByRole('heading',{name:'No attendance records'});
  });
  it('downloads real monthly CSV bytes and displays categories from the report API',async()=>{
    await t.hardware('post','/hardware/events',{events:[t.hwEvent()]}).expect(200);
    const blobs:Blob[]=[],click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>undefined);
    Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn((blob:Blob)=>{blobs.push(blob);return 'blob:synthetic-browser-download';})});
    Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()});
    mount(await browser(),'/admin/reports');await screen.findByRole('heading',{name:/2026-11 · Asia\/Kolkata/});expect(screen.getByRole('columnheader',{name:'Pending h'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Download month CSV'}));await waitFor(()=>expect(click).toHaveBeenCalledTimes(1));expect(blobs).toHaveLength(1);expect(await blobs[0]!.text()).toContain('REQUIRES_REVIEW');expect(await blobs[0]!.text()).toContain('"HW"');
  });
  it('shows loading and permission denial, retries read errors and handles expiry through login',async()=>{
    const client=await browser();let release:()=>void=()=>undefined;
    const original=client.request.bind(client),gate=new Promise<void>(resolve=>{release=resolve;});
    const spy=vi.spyOn(client,'request').mockImplementation(async(path,...rest)=>{if(path.includes('/timeline'))await gate;return original(path,...rest);});
    mount(client,'/admin/employees/'+t.employee.id+'/corrections');expect(await screen.findByText('Loading correction timeline…')).toBeInTheDocument();release();await screen.findByRole('heading',{name:'Correct attendance'});spy.mockRestore();cleanup();
    const failure=vi.spyOn(client,'request').mockRejectedValueOnce(new ApiError(503,'DEPENDENCY_UNAVAILABLE','Temporary read failure.'));
    mount(client,'/admin/reviews/'+crypto.randomUUID());await screen.findByText('Temporary read failure.');fireEvent.click(screen.getByRole('button',{name:'Try again'}));await screen.findByRole('heading',{name:'Access unavailable'});await waitFor(()=>expect(failure).toHaveBeenCalledTimes(2));failure.mockRestore();cleanup();
    await t.f.migrator.query('UPDATE attendance_private.auth_sessions SET revoked_at=now() WHERE user_id=$1',[client.snapshot().user!.id]);mount(client,'/admin/employees/'+t.employee.id+'/corrections');await screen.findByRole('heading',{name:'Sign in to Markora'});expect(screen.getByText('Your session expired. Sign in again.')).toBeInTheDocument();
  });
});
