import { mkdir,mkdtemp,readFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { describe,expect,it } from 'vitest';
import { startDropboxOAuth,prepareDropboxCredentialFile } from '../../scripts/dropbox-oauth-flow.js';
import { removeTestDirectory } from '../../scripts/test-files.js';
import { MockDropbox,MOCK_DROPBOX_CONFIG } from '../p07-dropbox-mock.js';

describe('P07 private operator onboarding without browser automation',()=>{
  it('keeps invalid callback state from consuming the flow and never exposes the credential in its response',async()=>{
    const mock=new MockDropbox(),flow=await startDropboxOAuth({...MOCK_DROPBOX_CONFIG,port:0,fetcher:mock.fetch}),authorization=new URL(flow.authorizationUrl),callback=authorization.searchParams.get('redirect_uri')!,state=authorization.searchParams.get('state')!;
    try {
      expect((await fetch(callback+'?code=synthetic-code&state=wrong')).status).toBe(400);expect(mock.calls).toHaveLength(0);
      expect((await fetch(callback,{method:'POST'})).status).toBe(400);
      const response=await fetch(callback+'?code=synthetic-code&state='+state);expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');expect(await response.text()).not.toMatch(/synthetic-code|synthetic-offline-token|synthetic-app-secret/);expect(await flow.result).toBe('synthetic-offline-token');
    } finally {flow.close();}
  });
  it('exchanges a valid callback only once even while the token response is pending',async()=>{
    const mock=new MockDropbox();let arrived!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>{arrived=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
    const fetcher:typeof fetch=async(input,init)=>{arrived();await gate;return mock.fetch(input,init);},flow=await startDropboxOAuth({...MOCK_DROPBOX_CONFIG,port:0,fetcher}),authorization=new URL(flow.authorizationUrl),callback=authorization.searchParams.get('redirect_uri')!+'?code=synthetic-code&state='+authorization.searchParams.get('state');
    const first=fetch(callback);await ready;
    try {expect((await fetch(callback)).status).toBe(409);release();expect((await first).status).toBe(200);expect(await flow.result).toBe('synthetic-offline-token');expect(mock.refreshes).toBe(1);}
    finally {release();flow.close();}
  });
  it('expires abandoned authorization and accepts a provider refusal without leaking provider text',async()=>{
    const expired=await startDropboxOAuth({...MOCK_DROPBOX_CONFIG,port:0,timeoutMs:30});await expect(expired.result).rejects.toMatchObject({code:'DROPBOX_OAUTH_TIMEOUT'});expired.close();
    const flow=await startDropboxOAuth({...MOCK_DROPBOX_CONFIG,port:0}),authorization=new URL(flow.authorizationUrl),callback=authorization.searchParams.get('redirect_uri')!;
    try {const response=await fetch(callback+'?error=access_denied&error_description=private-provider-text&state='+authorization.searchParams.get('state'));expect(response.status).toBe(400);expect(await response.text()).not.toContain('private-provider-text');await expect(flow.result).rejects.toMatchObject({code:'DROPBOX_OAUTH_DENIED'});}
    finally {flow.close();}
  });
  it('writes only a new protected ignored credential file and refuses traversal or overwrites',async()=>{
    const root=resolve('.test-postgres');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'oauth-'));
    try {
      await expect(prepareDropboxCredentialFile(directory,'../outside.env')).rejects.toMatchObject({code:'DROPBOX_PRIVATE_OUTPUT_REQUIRED'});
      await expect(prepareDropboxCredentialFile(directory,'.env')).rejects.toMatchObject({code:'DROPBOX_PRIVATE_OUTPUT_REQUIRED'});
      const file=await prepareDropboxCredentialFile(directory,'.private/onboarding/refresh.env');
      try {await file.save('synthetic-offline-token');}finally{await file.close();}
      expect(await readFile(file.path,'utf8')).toBe('DROPBOX_REFRESH_TOKEN=synthetic-offline-token\n');await expect(prepareDropboxCredentialFile(directory,'.private/onboarding/refresh.env')).rejects.toThrow();
    } finally {await removeTestDirectory(directory);}
  });
});
