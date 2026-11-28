import { useState } from 'react';
import { auditSchema, pageSchema } from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { useResource } from '../lib/useResource.js';
import { PageControls } from '../components/PageControls.js';
import { Loading, ResourceError } from '../components/Feedback.js';

const auditPage = pageSchema(auditSchema);
export function Audit() {
  const { state } = useAuth(), [cursor, setCursor] = useState<string | null>(null);
  const resource = useResource((state.user?.role === 'SUPER_ADMIN' ? '/super/audit' : '/admin/audit') + '?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), auditPage);
  return <>
    <div className="page-heading"><div><div className="eyebrow">ACCOUNTABILITY</div><h1>Audit trail</h1><p>Recorded account, device and administrative changes in your authorized scope.</p></div><button className="button button-quiet" onClick={resource.refresh} disabled={resource.loading}>Refresh audit</button></div>
    <section className="data-panel">{resource.loading ? <Loading text="Loading audit records…" /> : resource.error ? <ResourceError message={resource.error} denied={resource.denied} retry={resource.refresh} /> :
      !resource.data?.items.length ? <div className="empty-state"><h2>No audit records in this scope</h2><p>Authorized changes appear here as they occur.</p></div> :
        <div className="table-scroll"><table><thead><tr><th>Time</th><th>Action</th><th>Actor</th><th>Details</th></tr></thead><tbody>
          {resource.data.items.map(record => <tr key={record.id}><td>{new Date(record.created_at).toLocaleString()}</td><td>{record.action.replaceAll('_', ' ')}</td><td>{record.actor_type}<span className="cell-detail">{record.actor_id}</span></td><td><details><summary>View details</summary><p className="field-help">{record.reason}</p><pre>{JSON.stringify(record.metadata, null, 2)}</pre><span className="request-reference">{record.request_id}</span></details></td></tr>)}
        </tbody></table></div>}</section>
    <PageControls first previous={!!cursor} next={resource.data?.next_cursor} busy={resource.loading} onPrevious={() => setCursor(null)} onNext={() => setCursor(resource.data?.next_cursor ?? null)} />
  </>;
}
