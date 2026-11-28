import { loadConfig } from '../../apps/api/src/config/env.js';
import { Database } from '../../apps/api/src/db/database.js';
import { createLogger } from '../../apps/api/src/logging/logger.js';
import { createApp } from '../../apps/api/src/app.js';
import { MockDropbox } from '../p07-dropbox-mock.js';
import { createServer } from 'node:http';

if(process.env.INTEGRATION_TEST_ONLY!=='true' || process.env.DATABASE_MODE!=='test' || !process.send)throw new Error('Use the disposable P07 UI harness');
const config=loadConfig(),logger=createLogger({environment:'test',logLevel:'silent'}),database=new Database(config,logger),mock=new MockDropbox();
const retentionDatabase=new Database({...config,databaseUrl:config.retentionDatabaseUrl},logger,'markora_retention');
const configured=createApp(config,database,logger,{archiveStore:mock.client(),retentionDatabase}),unconfigured=createApp({...config,dropbox:undefined},database,logger);
let available=true,release:(()=>void)|undefined,stopping=false;
const server=createServer((request,response)=>(available?configured:unconfigured)(request,response));
server.listen(config.port,'127.0.0.1');
async function shutdown() {
  if(stopping)return;stopping=true;release?.();server.closeIdleConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));await retentionDatabase.close();await database.close();if(process.connected)process.disconnect();
}
process.on('message',(message:unknown)=>{
  if(!message || typeof message!=='object')return;
  const command=message as {id?:string;kind?:string;fault?:string|null;available?:boolean};
  if(typeof command.id!=='string')return;
  switch(command.kind) {
    case 'reset':mock.files.clear();mock.history.clear();mock.calls=[];mock.uploads=0;mock.fault=null;mock.onDownload=undefined;release?.();release=undefined;available=true;break;
    case 'fault':mock.fault=command.fault ?? null;break;
    case 'available':available=command.available===true;break;
    case 'hold-downloads':{const gate=new Promise<void>(resolve=>{release=resolve;});mock.onDownload=()=>gate;break;}
    case 'release-downloads':release?.();mock.onDownload=undefined;release=undefined;break;
    case 'shutdown':void shutdown();return;
    default:return;
  }
  process.send?.({id:command.id});
});
process.once('SIGINT',()=>void shutdown());process.once('SIGTERM',()=>void shutdown());
process.once('disconnect',()=>{if(!stopping)void shutdown();});
