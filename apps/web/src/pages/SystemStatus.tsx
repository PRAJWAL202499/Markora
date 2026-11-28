import { StatusBadge } from '../components/StatusBadge.js';
import { useHealth } from '../lib/useHealth.js';
import { systemStatusSchema } from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { useResource } from '../lib/useResource.js';
import { Loading, ResourceError } from '../components/Feedback.js';

export function SystemStatus() {
  const health = useHealth();
  const {state}=useAuth();
  const status=useResource(state.user?.role==='SUPER_ADMIN'?'/super/system-status':null,systemStatusSchema);
  return <>
    <div className="page-heading"><div><div className="eyebrow">WORKSPACE CONNECTION</div><h1>System status</h1><p>Current availability of the service and its database.</p></div><button className="button button-solid" onClick={health.refresh} disabled={health.pending}>{health.pending ? 'Checking…' : 'Check connection'}</button></div>
    <section className="status-panel" aria-label="Connection results" aria-live="polite">
      {[{ title: 'API', result: health.api, description: 'Service connectivity and availability.' }, { title: 'Database', result: health.database, description: 'Database connectivity and readiness.' }].map(item =>
        <article className="status-row" key={item.title}><div><h2>{item.title}</h2><p>{item.description}</p>{item.result.requestId && <span className="request-reference">Request reference: {item.result.requestId}</span>}</div><StatusBadge status={item.result.status} /></article>
      )}
      <div className="status-note">{health.checkedAt ? 'Last checked at ' + health.checkedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST' : 'Checking availability…'}</div>
    </section>
    {!health.pending && health.database.status !== 'available' && <div className="connection-note"><h2>Connection needs attention</h2><p>The database is not ready. An administrator can check its connection settings before account setup begins.</p></div>}
    {state.user?.role==='SUPER_ADMIN' && <section className="data-panel"><div className="panel-header"><h2>Storage and operations</h2><button className="button button-quiet" disabled={status.loading} onClick={status.refresh}>Refresh operations</button></div>{status.loading?<Loading text="Loading operations status…"/>:status.error?<ResourceError message={status.error} denied={status.denied} retry={status.refresh}/>:status.data?<><dl className="facts-grid"><div><dt>Database storage</dt><dd>{(status.data.db_used_bytes/1048576).toFixed(2)} MiB measured</dd></div><div><dt>Object storage</dt><dd>{status.data.storage_used_bytes===null?'Unavailable':status.data.storage_used_bytes+' bytes'}</dd></div><div><dt>Stale terminals</dt><dd>{status.data.stale_terminals}</dd></div><div><dt>Stale displays</dt><dd>{status.data.stale_displays}</dd></div><div><dt>Open reviews</dt><dd>{status.data.open_reviews}</dd></div><div><dt>Last stale-session scan</dt><dd>{status.data.latest_stale_scan?status.data.latest_stale_scan.status+' · '+status.data.latest_stale_scan.processed_count+' flagged':'No run recorded'}</dd></div><div><dt>Archives</dt><dd>{status.data.archive_status.replaceAll('_',' ')}</dd></div><div><dt>Verified backup</dt><dd>{status.data.last_verified_backup_at ?? 'Unverified'}</dd></div><div><dt>Isolated restore</dt><dd>{status.data.last_restore_test_at ?? 'Unverified'}</dd></div></dl>{status.data.warnings.map(w=><p className="field-help" key={w}>{w}</p>)}</>:null}</section>}
  </>;
}
