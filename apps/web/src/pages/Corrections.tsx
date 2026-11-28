import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { correctionPreviewSchema, correctionResultSchema, employeeTimelineSchema, type CorrectionInput, type CorrectionOperation, type CorrectionCommit } from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { useResource } from '../lib/useResource.js';
import { ApiError } from '../lib/api.js';
import { Feedback, Loading, ResourceError } from '../components/Feedback.js';
import { Timeline } from '../components/Timeline.js';

export function Corrections() {
  const {employeeId=''}=useParams(),[params]=useSearchParams(),{client}=useAuth();
  const resource=useResource('/admin/employees/'+employeeId+'/timeline',employeeTimelineSchema);
  const [kind,setKind]=useState<CorrectionOperation['kind']>(params.get('hardware')?'ACCEPT_HW':'ADD'),[intent,setIntent]=useState<'IN'|'OUT'>('OUT'),[target,setTarget]=useState(params.get('hardware') ?? ''),[effective,setEffective]=useState(params.get('captured') ?? new Date().toISOString());
  const [operations,setOperations]=useState<CorrectionOperation[]>([]),[reason,setReason]=useState(''),[preview,setPreview]=useState<ReturnType<typeof correctionPreviewSchema.parse>|null>(null),[ack,setAck]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),[notice,setNotice]=useState(''),[stale,setStale]=useState(false),[pending,setPending]=useState<CorrectionCommit|null>(null);
  const base='/admin/employees/'+employeeId+'/corrections/';
  const [expired,setExpired]=useState(false);
  useEffect(()=>{if(!preview)return;const timer=setTimeout(()=>setExpired(true),Math.max(0,Date.parse(preview.expires_at)-Date.now()));return ()=>clearTimeout(timer);},[preview]);
  async function commit(body:CorrectionCommit) {
    setBusy(true);setError(undefined);
    try {const result=correctionResultSchema.parse(await client.request(base+'commit','POST',body));setNotice('Correction committed. Current state: '+result.state.state+'. Projection '+result.state.projection_version+'.');setPreview(null);setOperations([]);setPending(null);setAck(false);resource.refresh();}
    catch(e){setError(e);if(e instanceof ApiError && e.status===409){setStale(true);setPending(null);}else if(!(e instanceof ApiError) || e.status===0 || e.status>=500){setPending(body);}}
    finally{setBusy(false);}
  }
  if(resource.loading)return <Loading text="Loading correction timeline…"/>;
  if(resource.error || !resource.data)return <ResourceError message={resource.error} denied={resource.denied} retry={resource.refresh}/>;
  const data=resource.data;
  const refresh=()=>{setPreview(null);setAck(false);setStale(false);setError(undefined);resource.refresh();};
  return <>
    <Link className="text-link back-link" to={'/admin/employees/'+employeeId}>← Employee account</Link><div className="page-heading"><div><div className="eyebrow">AUDITED ATTENDANCE CORRECTION</div><h1>Correct attendance</h1><p>Review every proposed change before committing. Times below use {data.timezone}.</p></div></div>
    <Feedback error={error} success={notice}/>
    {stale && <div className="connection-note" role="status"><h2>Preview needs attention</h2><p>The correction could not be committed. Reload and preview the same intended operations against the current timeline.</p><button className="button button-solid" onClick={refresh}>Reload timeline and preview again</button></div>}
    {pending && <div className="connection-note"><h2>Commit result is uncertain</h2><p>Check the exact same correction request to recover its server receipt.</p><button className="button button-solid" disabled={busy} onClick={()=>void commit(pending)}>Check correction result</button></div>}
    <section className="data-panel"><div className="panel-header"><h2>Current timeline · {data.state.state}</h2><span>Projection {data.state.projection_version}</span></div><Timeline events={data.events} sessions={data.sessions} timezone={data.timezone}/></section>
    {!preview && !pending && <section className="data-panel"><div className="panel-header"><h2>Proposed changes</h2></div><fieldset disabled={busy || stale} className="correction-fields"><legend className="sr-only">Correction operations</legend>
      <label>Operation<select value={kind} onChange={e=>setKind(e.target.value as CorrectionOperation['kind'])}><option value="ADD">Add verified attendance</option><option value="ACCEPT_HW">Accept hardware observation</option><option value="REJECT_HW">Reject hardware observation</option><option value="VOID_EVENT">Void accepted event</option></select></label>
      {kind==='ADD'?<label>Intent<select value={intent} onChange={e=>setIntent(e.target.value as 'IN'|'OUT')}><option>IN</option><option>OUT</option></select></label>:kind==='VOID_EVENT'?<label>Accepted event<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose event</option>{data.events.filter(e=>e.disposition==='ACCEPTED').map(e=><option key={e.id} value={e.id}>{e.intent} · {e.effective_at} · {e.source}</option>)}</select></label>:<label>Hardware observation ID<input value={target} onChange={e=>setTarget(e.target.value)} placeholder="Receipt UUID from review details"/></label>}
      {(kind==='ADD' || kind==='ACCEPT_HW') && <label>Reviewed effective time (UTC)<input aria-label="Reviewed effective time (UTC)" aria-describedby="correction-time-help" value={effective} onChange={e=>setEffective(e.target.value)} placeholder="2026-11-19T04:30:00Z"/><span id="correction-time-help" className="field-help">Use an ISO timestamp with Z or an explicit offset.</span></label>}
      <button className="button button-quiet" type="button" disabled={kind!=='ADD' && !target} onClick={()=>{const op:CorrectionOperation=kind==='ADD'?{kind,intent,effective_at:effective}:kind==='ACCEPT_HW'?{kind,target_id:target,effective_at:effective}:{kind,target_id:target};setOperations(old=>[...old,op]);}}>Add proposed change</button>
      <ol className="operation-list">{operations.map((op,index)=><li key={index}><span>{op.kind} {'intent' in op?op.intent:''} {'effective_at' in op?op.effective_at:''} {'target_id' in op?op.target_id:''}</span><button className="text-link danger-link" aria-label={'Remove change '+(index+1)} onClick={()=>setOperations(old=>old.filter((_,i)=>i!==index))}>Remove</button></li>)}</ol>
      <label>Correction reason<textarea minLength={10} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Explain the verified facts and intended correction"/></label>
      <button className="button button-solid" disabled={!operations.length || operations.length>100 || reason.trim().length<10} onClick={async()=>{setBusy(true);setError(undefined);try{const input:CorrectionInput={projection_version:data.state.projection_version,operations,reason:reason.trim()};setPreview(correctionPreviewSchema.parse(await client.request(base+'preview','POST',input)));setAck(false);setExpired(false);}catch(e){setError(e);if(e instanceof ApiError && e.status===409)setStale(true);}finally{setBusy(false);}}}>{busy?'Validating timeline…':'Preview correction'}</button>
    </fieldset></section>}
    {preview && <section className="data-panel"><div className="panel-header"><h2>Correction preview</h2><span>Projection {preview.projection_version}</span></div><p className="panel-copy">Reason: {preview.reason}</p><div className="projection-comparison"><article><h3>Before · {preview.before.state.state}</h3><Timeline events={preview.before.events} sessions={preview.before.sessions} timezone={data.timezone}/></article><article><h3>After · {preview.after.state.state}</h3><Timeline events={preview.after.events} sessions={preview.after.sessions} timezone={data.timezone}/></article></div>
      {expired && <p role="status" className="field-help">This preview expired. Edit the proposed changes and preview again.</p>}{preview.warnings.map(w=><p className="field-help" key={w}>{w}</p>)}<p className="field-help">Preview expires at {new Date(preview.expires_at).toLocaleTimeString('en-IN',{timeZone:data.timezone})} ({data.timezone}).</p>
      {preview.changes_current_state && <label className="check-label"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>I acknowledge the employee’s current attendance state or open session will change from {preview.before.state.state} to {preview.after.state.state}.</label>}
      <div className="row-actions"><button className="button button-quiet" disabled={busy || !!pending} onClick={()=>{setPreview(null);setAck(false);}}>Edit proposed changes</button><button className="button button-solid" disabled={busy || stale || !!pending || (preview.changes_current_state && !ack) || expired} onClick={()=>void commit({projection_version:preview.projection_version,operations:preview.operations,reason:preview.reason,preview_token:preview.preview_token,idempotency_key:crypto.randomUUID(),acknowledge_current_state_change:ack})}>{busy?'Committing…':'Confirm and commit correction'}</button></div>
    </section>}
  </>;
}
