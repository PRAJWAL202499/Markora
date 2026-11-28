import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { activationSchema, deviceSchema, pageSchema, userSchema, type Device, type User } from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { useResource } from '../lib/useResource.js';
import { activationLink } from '../lib/activationLink.js';
import { AccountEditor } from '../components/AccountEditor.js';
import { ConfirmDialog } from '../components/Modal.js';
import { OutletPicker } from '../components/OutletPicker.js';
import { PageControls } from '../components/PageControls.js';
import { SecretPanel } from '../components/SecretPanel.js';
import { Feedback, Loading, ResourceError } from '../components/Feedback.js';
import { EmployeeHistory } from './Reports.js';

const employeesPage = pageSchema(userSchema), devicesPage = pageSchema(deviceSchema);
export function Employees() {
  const { client } = useAuth();
  const [outlet, setOutlet] = useState(''), [search, setSearch] = useState(''), [draft, setDraft] = useState('');
  const [cursors, setCursors] = useState<(string | null)[]>([null]), [page, setPage] = useState(0);
  const [editor, setEditor] = useState(false), [link, setLink] = useState(''), [notice, setNotice] = useState('');
  const [action, setAction] = useState<{ user: User; kind: 'deactivate' | 'activation' } | null>(null);
  const path = outlet ? '/admin/outlets/' + outlet + '/employees?limit=25&search=' + encodeURIComponent(search) +
    (cursors[page] ? '&cursor=' + encodeURIComponent(cursors[page]!) : '') : null;
  const resource = useResource(path, employeesPage);
  return <>
    <div className="page-heading"><div><div className="eyebrow">PEOPLE</div><h1>Employees</h1><p>Accounts and approved devices for your authorized outlet.</p></div>
      <button className="button button-solid" disabled={!outlet} onClick={() => setEditor(true)}>Create employee</button></div>
    <Feedback success={notice} />{link && <SecretPanel title="Account access link" value={link} onDismiss={() => setLink('')} />}
    <div className="filters"><OutletPicker value={outlet} onChange={id => { setOutlet(id); setPage(0); setCursors([null]); }} />
      <form className="search-form" onSubmit={event => { event.preventDefault(); setSearch(draft.trim()); setPage(0); setCursors([null]); }}>
        <label>Search employees<input type="search" value={draft} maxLength={120} onChange={event => setDraft(event.target.value)} placeholder="Name or login" /></label>
        <button className="button button-quiet">Search</button>
      </form></div>
    <section className="data-panel">
      {resource.loading ? <Loading text="Loading employees…" /> : resource.error ? <ResourceError message={resource.error} denied={resource.denied} retry={resource.refresh} /> :
        !resource.data?.items.length ? <div className="empty-state"><h2>{outlet ? 'No employees found' : 'Choose an outlet'}</h2><p>{outlet ? 'Create an employee account or try another search.' : 'Select an authorized outlet to view its accounts.'}</p></div> :
          <div className="table-scroll"><table><caption className="sr-only">Employee accounts</caption><thead><tr><th>Name</th><th>Login</th><th>Status</th><th>Actions</th></tr></thead><tbody>
            {resource.data.items.map(user => <tr key={user.id}><td><Link className="row-link" to={'/admin/employees/' + user.id}>{user.name}</Link></td><td>{user.login}</td><td><span className={'record-status ' + (user.active ? 'record-active' : '')}>{user.active ? 'Active' : 'Inactive'}</span>{!user.password_set && <span className="cell-detail">Activation required</span>}</td>
              <td className="row-actions"><Link className="text-link" to={'/admin/employees/' + user.id}>Account & devices</Link>
                {user.active && <><button className="text-link" onClick={() => setAction({ user, kind: 'activation' })}>Issue access link</button>
                  <button className="text-link danger-link" onClick={() => setAction({ user, kind: 'deactivate' })}>Deactivate</button></>}</td></tr>)}
          </tbody></table></div>}
    </section>
    <PageControls previous={page > 0} next={resource.data?.next_cursor} busy={resource.loading}
      onPrevious={() => setPage(value => value - 1)} onNext={() => { if (resource.data?.next_cursor) { setCursors(values => [...values.slice(0, page + 1), resource.data!.next_cursor]); setPage(value => value + 1); } }} />
    {editor && <AccountEditor outletId={outlet} onClose={() => setEditor(false)} onSaved={(token, warning) => { resource.refresh(); setNotice(warning ?? 'Employee account created.'); if (token) setLink(activationLink(token)); }} />}
    {action && <ConfirmDialog title={action.kind === 'deactivate' ? 'Deactivate employee' : 'Issue account access link'}
      description={action.kind === 'deactivate' ? 'This ends the employee’s sessions and prevents sign-in. Open attendance sessions must be resolved first.' : 'A new single-use link replaces any outstanding link. Deliver it privately to this employee.'}
      onClose={() => setAction(null)} onConfirm={async reason => {
        if (action.kind === 'deactivate') await client.request('/admin/employees/' + action.user.id, 'PATCH', { active: false, reason });
        else setLink(activationLink(activationSchema.parse(await client.request('/admin/employees/' + action.user.id + '/activation', 'POST', { reason }))));
        setNotice(action.kind === 'deactivate' ? 'Employee deactivated.' : 'Private account link issued.'); resource.refresh();
      }} />}
  </>;
}
export function EmployeeDetails() {
  const { employeeId = '' } = useParams(), { client, state } = useAuth();
  const resource = useResource('/admin/employees/' + employeeId, userSchema);
  const [editor, setEditor] = useState(false), [transfer, setTransfer] = useState(false), [outlet, setOutlet] = useState('');
  const [effective, setEffective] = useState(() => new Date().toISOString()), [notice, setNotice] = useState(''), [link, setLink] = useState('');
  if (resource.loading) return <Loading text="Loading employee account…" />;
  if (resource.error || !resource.data) return <ResourceError message={resource.error} denied={resource.denied} retry={resource.refresh} />;
  const user = resource.data;
  return <>
    <Link className="text-link back-link" to="/admin/employees">← Employees</Link><div className="page-heading"><div><div className="eyebrow">EMPLOYEE ACCOUNT</div><h1>{user.name}</h1><p>{user.login} · {user.active ? 'Active' : 'Inactive'}</p></div><div className="row-actions">
      <button className="button button-quiet" onClick={() => setEditor(true)}>Edit account</button>
      {state.user?.role === 'SUPER_ADMIN' && <button className="button button-quiet" onClick={() => { setEffective(new Date().toISOString()); setTransfer(true); }}>Transfer outlet</button>}</div></div>
    <Feedback success={notice} />{link && <SecretPanel title="Account access link" value={link} onDismiss={() => setLink('')} />}
    <DevicePanel employeeId={user.id} />
    <EmployeeHistory employeeId={user.id}/>
    {editor && <AccountEditor target={user} onClose={() => setEditor(false)} onSaved={token => { resource.refresh(); if (token) setLink(activationLink(token)); setNotice('Employee account updated.'); }} />}
    {transfer && <ConfirmDialog title="Transfer employee" description="Move the current outlet assignment. This ends all employee sessions and revokes old sensor bindings; an open attendance session blocks the transfer."
      onClose={() => setTransfer(false)} onConfirm={async reason => {
        await client.request('/super/employees/' + employeeId + '/transfer', 'POST', { outlet_id: outlet, effective_at: effective, reason });
        resource.refresh(); setNotice('Employee outlet assignment updated.');
      }}>
      <OutletPicker value={outlet} onChange={setOutlet} activeOnly /><label>Effective at (UTC)<input required value={effective} onChange={event => setEffective(event.target.value)} /></label>
    </ConfirmDialog>}
  </>;
}
function DevicePanel({ employeeId }: { employeeId: string }) {
  const { client } = useAuth();
  const [cursor, setCursor] = useState<string | null>(null), [action, setAction] = useState<{ device: Device; kind: 'approve' | 'reject' | 'revoke' } | null>(null);
  const [revokePrevious, setRevokePrevious] = useState(false), [notice, setNotice] = useState('');
  const resource = useResource('/admin/employees/' + employeeId + '/devices?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), devicesPage);
  const hasActive = resource.data?.items.some(device => device.status === 'ACTIVE') ?? false;
  return <section className="data-panel"><div className="panel-header"><h2>Employee devices</h2><button className="button button-quiet" onClick={resource.refresh} disabled={resource.loading}>Refresh devices</button></div>
    <Feedback success={notice} />
    {resource.loading ? <Loading text="Loading devices…" /> : resource.error ? <ResourceError message={resource.error} denied={resource.denied} retry={resource.refresh} /> :
      !resource.data?.items.length ? <div className="empty-state"><h3>No devices registered</h3><p>The employee registers their public device identity from the Markora employee app.</p></div> :
        <div className="table-scroll"><table><thead><tr><th>Device</th><th>Status</th><th>Approval request</th><th>Actions</th></tr></thead><tbody>
          {resource.data.items.map(device => <tr key={device.id}><td>{device.label}<span className="cell-detail">{device.id}</span></td><td>{device.status}</td>
            <td>{device.replacement_requested_at ? 'Replacement requested' : device.status === 'PENDING' && hasActive ? 'Awaiting employee replacement request' : device.status === 'PENDING' ? 'New registration' : '—'}</td>
            <td className="row-actions">{device.status === 'PENDING' && <>
              <button className="text-link" disabled={hasActive && !device.replacement_of} onClick={() => { setRevokePrevious(!!device.replacement_of); setAction({ device, kind: 'approve' }); }}>Approve</button>
              <button className="text-link danger-link" onClick={() => setAction({ device, kind: 'reject' })}>Reject</button></>}
              {['ACTIVE','PENDING'].includes(device.status) && <button className="text-link danger-link" onClick={() => setAction({ device, kind: 'revoke' })}>Revoke</button>}</td></tr>)}
        </tbody></table></div>}
    {resource.data?.next_cursor && <button className="button button-quiet" onClick={() => setCursor(resource.data!.next_cursor)}>More devices</button>}
    {cursor && <button className="button button-quiet" onClick={() => setCursor(null)}>First devices</button>}
    {action && <ConfirmDialog title={action.kind === 'approve' ? 'Approve employee device' : action.kind === 'reject' ? 'Reject device request' : 'Revoke employee device'}
      description={action.kind === 'approve' ? 'Approve this employee-owned public key. A replacement ends the previous phone’s sessions.' : 'This device will be unable to sign in with an approved session. Existing sessions are revoked.'}
      onClose={() => setAction(null)} onConfirm={async reason => {
        await client.request('/admin/devices/' + action.device.id + '/' + action.kind, 'POST', { reason, ...(action.kind === 'approve' ? { revoke_previous: revokePrevious } : {}) });
        setNotice('Device ' + (action.kind === 'approve' ? 'approved.' : action.kind === 'reject' ? 'rejected.' : 'revoked.')); resource.refresh();
      }}>
      {action.kind === 'approve' && action.device.replacement_of && <label className="check-label"><input type="checkbox" required checked={revokePrevious} onChange={event => setRevokePrevious(event.target.checked)} />Revoke the previous approved phone</label>}
    </ConfirmDialog>}
  </section>;
}
