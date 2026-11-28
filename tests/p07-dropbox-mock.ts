import { DropboxClient,type DropboxFile } from '../apps/api/src/modules/archives/dropbox.js';
export const MOCK_DROPBOX_CONFIG={appKey:'synthetic-app-key',appSecret:'synthetic-app-secret',refreshToken:'synthetic-refresh-token',rootPath:''};
type Stored={metadata:DropboxFile;bytes:Buffer};
export class MockDropbox {
  files=new Map<string,Stored>();history=new Map<string,Stored>();calls:string[]=[];uploads=0;refreshes=0;
  fault:string|null=null;onUpload:(()=>Promise<void>)|undefined;onDownload:(()=>Promise<void>)|undefined;
  readonly fetch:typeof fetch=async(input,init)=>{
    const url=String(input);this.calls.push(url);
    const response=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
    if(url.endsWith('/oauth2/token')){this.refreshes++;return this.fault==='refresh'?response({error:'invalid_grant'},400):response({access_token:'synthetic-access-token',expires_in:14400,refresh_token:'synthetic-offline-token',scope:'files.content.read files.content.write files.metadata.read'});}
    if(url.endsWith('/get_metadata')) {
      const arg=JSON.parse(String(init?.body));const file=this.files.get(arg.path);
      if(!file)return response({error_summary:'path/not_found/'},409);
      if(this.fault==='missing')return response({error_summary:'path/not_found/'},409);
      const f={...file.metadata};if(this.fault==='path')f.path_display='/wrong.csv';if(this.fault==='revision')f.rev='wrong-revision';if(this.fault==='size')f.size++;
      return response(f);
    }
    if(url.endsWith('/upload')) {
      if(this.fault==='upload')return response({},503);
      if(this.fault==='rate')return new Response('{}',{status:429,headers:{'Retry-After':'17'}});
      const arg=JSON.parse(new Headers(init?.headers).get('Dropbox-API-Arg')!);const previous=this.files.get(arg.path);
      if(arg.autorename!==false || arg.strict_conflict!==true || (previous?arg.mode.update!==previous.metadata.rev:arg.mode['.tag']!=='add'))return response({},409);
      const bytes=Buffer.from(init?.body as Uint8Array),rev='rev-'+(++this.uploads);
      const metadata={id:previous?.metadata.id ?? 'id:mock-'+this.uploads,path_display:arg.path,path_lower:arg.path.toLowerCase(),size:bytes.length,rev};
      const file={metadata,bytes};this.files.set(arg.path,file);this.history.set(metadata.id+':'+rev,file);
      await this.onUpload?.();return response(metadata);
    }
    if(url.endsWith('/download')) {
      const arg=JSON.parse(new Headers(init?.headers).get('Dropbox-API-Arg')!);
      if(arg.rev!==undefined || typeof arg.path!=='string' || !arg.path.startsWith('rev:'))return response({},400);
      const file=[...this.history.values()].find(stored=>stored.metadata.rev===arg.path.slice(4));
      if(!file)return response({},409);
      await this.onDownload?.();const bytes=Buffer.from(file.bytes),metadata={...file.metadata};
      if(this.fault==='checksum' && bytes.length)bytes[0]=bytes[0]!^1;
      if(this.fault==='download-revision')metadata.rev='wrong-revision';
      return new Response(new Uint8Array(bytes),{status:200,headers:{'Dropbox-API-Result':JSON.stringify(metadata)}});
    }
    throw new Error('Unexpected mock Dropbox endpoint');
  };
  client() {return new DropboxClient(MOCK_DROPBOX_CONFIG,this.fetch);}
}
