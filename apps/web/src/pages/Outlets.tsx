import { useState } from 'react';
import { outletSchema, pageSchema, qrRotationResultSchema, type Outlet } from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { useResource } from '../lib/useResource.js';
import { Modal, ConfirmDialog } from '../components/Modal.js';
import { PageControls } from '../components/PageControls.js';
import { Feedback, Loading, ResourceError } from '../components/Feedback.js';

const outletsPage = pageSchema(outletSchema);
export function Outlets() {
  const { client } = useAuth();
  const [rotation, setRotation] = useState<Outlet | null>(null);
  const [cursor, setCursor] = useState<string | null>(null), [editor, setEditor] = useState<Outlet | 'create' | null>(null), [notice, setNotice] = useState('');
  const resource = useResource('/admin/outlets?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), outletsPage);
  return <>
    <div className="page-heading"><div><div className="eyebrow">WORKPLACE CONFIGURATION</div><h1>Outlets</h1><p>Outlet identity, active status and business timezone.</p></div><button className="button button-solid" onClick={() => setEditor('create')}>Create outlet</button></div>
    <Feedback success={notice} /><section className="data-panel">{resource.loading ? <Loading text="Loading outlets…" /> : resource.error ? <ResourceError message={resource.error} retry={resource.refresh} denied={resource.denied} /> :
      !resource.data?.items.length ? <div className="empty-state"><h2>No outlets configured</h2><p>Create an outlet before adding its employee and administrator accounts.</p></div> :
        <div className="table-scroll"><table><thead><tr><th>Outlet</th><th>Code</th><th>Timezone</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {resource.data.items.map(outlet => <tr key={outlet.id}><td>{outlet.name}</td><td>{outlet.code}</td><td>{outlet.timezone}</td><td>{outlet.active ? 'Active' : 'Inactive'}</td><td className="row-actions"><button className="text-link" onClick={() => setEditor(outlet)}>Edit outlet</button>{outlet.active && <button className="text-link" onClick={() => setRotation(outlet)}>Rotate QR key</button>}</td></tr>)}
        </tbody></table></div>}</section>
    <PageControls first previous={!!cursor} next={resource.data?.next_cursor} busy={resource.loading} onPrevious={() => setCursor(null)} onNext={() => setCursor(resource.data?.next_cursor ?? null)} />
    {editor && <OutletEditor target={editor === 'create' ? undefined : editor} onClose={() => setEditor(null)} onSaved={() => { resource.refresh(); setNotice('Outlet saved.'); }} />}
    {rotation && <ConfirmDialog title="Rotate outlet QR key" description="The new signing key stays on the server and activates at the next 30-second refresh. Previous tokens retain only their existing short acceptance window."
      onClose={() => setRotation(null)} onConfirm={async reason => {
        const result = qrRotationResultSchema.parse(await client.request('/super/outlets/' + rotation.id + '/rotate-qr-key', 'POST', { reason }));
        setNotice('QR key rotated for ' + rotation.name + '. Previous key expires ' + new Date(result.previous_key_expires_at).toLocaleString() + '.');
      }} />}
  </>;
}
function OutletEditor({ target, onClose, onSaved }: { target?: Outlet | undefined; onClose: () => void; onSaved: () => void }) {
  const { client } = useAuth();
  const [name, setName] = useState(target?.name ?? ''), [code, setCode] = useState(''), [timezone, setTimezone] = useState(target?.timezone ?? 'Asia/Kolkata');
  const [active, setActive] = useState(target?.active ?? true), [reason, setReason] = useState(''), [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  return <Modal title={target ? 'Edit outlet' : 'Create outlet'} onClose={onClose} busy={busy}><form className="form-stack" onSubmit={async event => {
    event.preventDefault(); setBusy(true); setError(undefined);
    try {
      await client.request('/super/outlets' + (target ? '/' + target.id : ''), target ? 'PATCH' : 'POST', target
        ? { name: name.trim(), timezone: timezone.trim(), active, policy_version: target.policy_version, reason: reason.trim() }
        : { id: crypto.randomUUID(), code: code.trim().toUpperCase(), name: name.trim(), timezone: timezone.trim(), active });
      onSaved(); onClose();
    } catch (failure) { setError(failure); } finally { setBusy(false); }
  }}>
    <label>Outlet name<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
    {!target && <label>Code<input required minLength={2} maxLength={30} pattern="[A-Za-z0-9_\-]+" value={code} onChange={event => setCode(event.target.value)} /></label>}
    <label>IANA timezone<input required maxLength={100} value={timezone} onChange={event => setTimezone(event.target.value)} /></label>
    <p className="field-help">Timezone changes are blocked after the first accepted attendance event.</p>
    <label className="check-label"><input type="checkbox" checked={active} onChange={event => { setActive(event.target.checked); setConfirm(false); }} />Outlet active</label>
    {target && <label>Reason<textarea required minLength={10} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label>}
    {target && !active && <label className="check-label"><input type="checkbox" required checked={confirm} onChange={event => setConfirm(event.target.checked)} />I confirm deactivation and ending this outlet’s sessions</label>}
    <Feedback error={error} /><div className="form-actions"><button className="button button-quiet" type="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button button-solid" disabled={busy}>{busy ? 'Saving…' : 'Save outlet'}</button></div>
  </form></Modal>;
}
