import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  hardwareSchema, displaySchema, hardwareProvisionSchema, hardwareRotationSchema, bindingSchema,
  pageSchema, userSchema, outletSchema, pairingResultSchema, type Hardware, type DisplayRecord, type Binding
} from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { useResource } from '../lib/useResource.js';
import { Modal, ConfirmDialog } from '../components/Modal.js';
import { OutletPicker } from '../components/OutletPicker.js';
import { PageControls } from '../components/PageControls.js';
import { SecretPanel } from '../components/SecretPanel.js';
import { Feedback, Loading, ResourceError } from '../components/Feedback.js';

const hardwarePage = pageSchema(hardwareSchema), displaysPage = pageSchema(displaySchema), bindingsPage = pageSchema(bindingSchema), employeesPage = pageSchema(userSchema);
const outletsPage = pageSchema(outletSchema);
export function HardwareAdministration({ displays = false }: { displays?: boolean }) {
  const { client, state } = useAuth();
  const superAdmin = state.user?.role === 'SUPER_ADMIN', [cursor, setCursor] = useState<string | null>(null);
  const hardware = useResource(!displays ? (superAdmin ? '/super/hardware' : '/admin/hardware') + '?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '') : null, hardwarePage);
  const display = useResource(displays ? '/super/displays?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '') : null, displaysPage);
  const resource = displays ? display : hardware;
  const [healthTime, setHealthTime] = useState(() => Date.now());
  const refreshDisplays = display.refresh;
  useEffect(() => {
    if (!displays) return;
    const timer = setInterval(() => { setHealthTime(Date.now()); refreshDisplays(); }, 60000);
    return () => clearInterval(timer);
  }, [displays, refreshDisplays]);
  const outlets = useResource(displays ? '/admin/outlets?limit=100' : null, outletsPage);
  const [create, setCreate] = useState(false), [outlet, setOutlet] = useState(''), [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(), [secret, setSecret] = useState(''), [notice, setNotice] = useState('');
  const [action, setAction] = useState<{ record: Hardware | DisplayRecord; kind: 'revoke' | 'rotate-key' | 'sensor-reset' | 'pairing' } | null>(null), [physical, setPhysical] = useState(false);
  const records: (Hardware | DisplayRecord)[] = resource.data?.items ?? [];
  return <>
    <div className="page-heading"><div><div className="eyebrow">{displays ? 'DISPLAY REGISTRATION' : 'R307 TERMINAL ADMINISTRATION'}</div><h1>{displays ? 'Displays' : 'Fingerprint terminals'}</h1>
      <p>{displays ? 'Pair an ordinary PC browser with its outlet and manage display access.' : 'Terminal credentials, sensor identities and authorized bindings.'}</p></div>
      {displays && <button className="button button-quiet" onClick={resource.refresh}>Refresh status</button>}
      {superAdmin && <button className="button button-solid" onClick={() => { setCreate(true); setError(undefined); }}>{displays ? 'Register display' : 'Provision terminal'}</button>}</div>
    <Feedback success={notice} />{secret && <SecretPanel title={displays ? 'Display pairing token' : 'Terminal credential'} value={secret} onDismiss={() => setSecret('')} />}
    <section className="data-panel">{resource.loading ? <Loading text={displays ? 'Loading displays…' : 'Loading terminals…'} /> : resource.error ? <ResourceError message={resource.error} denied={resource.denied} retry={resource.refresh} /> :
      !records.length ? <div className="empty-state"><h2>{displays ? 'No displays registered' : 'No terminals provisioned'}</h2><p>{superAdmin ? 'Register a resource for an active outlet.' : 'Your super administrator can provision an outlet terminal.'}</p></div> :
        <div className="table-scroll"><table><thead><tr><th>{displays ? 'Display' : 'Terminal'}</th>{displays && <th>Outlet</th>}<th>Status</th>{displays ? <th>Last seen</th> : <th>Sensor</th>}<th>Actions</th></tr></thead><tbody>
          {records.map(record => <tr key={record.id}><td>{record.label}<span className="cell-detail">{record.id}</span></td>{displays && <td>{outlets.data?.items.find(item => item.id === record.outlet_id)?.name ?? record.outlet_id}</td>}<td>{record.status}
            {displays && record.status === 'ACTIVE' && <span className="cell-detail">{record.last_seen && healthTime - Date.parse(record.last_seen) < 90000 ? 'Online' : 'Offline'}</span>}</td>
            {displays ? <td>{record.last_seen ? <time dateTime={record.last_seen}>{new Date(record.last_seen).toLocaleString()}</time> : 'Never seen'}</td> : <td>Epoch {'sensor_epoch' in record ? record.sensor_epoch : '—'}</td>}
            <td className="row-actions">{!displays && <Link className="text-link" to={'/admin/hardware/' + record.id}>Sensor bindings</Link>}
              {displays && superAdmin && <button className="text-link" onClick={() => { setSecret(''); setAction({ record, kind: 'pairing' }); }}>{record.status === 'UNPAIRED' ? 'Generate pairing token' : 'Re-pair'}</button>}
              {superAdmin && record.status !== 'REVOKED' && <>
                {!displays && <><button className="text-link" onClick={() => setAction({ record, kind: 'rotate-key' })}>Rotate key</button><button className="text-link" onClick={() => { setPhysical(false); setAction({ record, kind: 'sensor-reset' }); }}>Sensor reset</button></>}
                <button className="text-link danger-link" onClick={() => setAction({ record, kind: 'revoke' })}>Revoke</button></>}</td></tr>)}
        </tbody></table></div>}</section>
    <PageControls first previous={!!cursor} next={resource.data?.next_cursor} busy={resource.loading} onPrevious={() => setCursor(null)} onNext={() => setCursor(resource.data?.next_cursor ?? null)} />
    {create && <Modal title={displays ? 'Register display' : 'Provision terminal'} onClose={() => setCreate(false)} busy={busy}><form className="form-stack" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError(undefined);
      try {
        const data = await client.request(displays ? '/super/displays' : '/super/hardware', 'POST', { id: crypto.randomUUID(), outlet_id: outlet, label: label.trim() });
        if (!displays) {
          const result = hardwareProvisionSchema.parse(data);
          setSecret('Device ID: ' + result.device.id + '\nKey ID: ' + result.device.key_id + '\nSecret (base64url): ' + result.secret_base64url);
        }
        setNotice(displays ? 'Display registration created.' : 'Terminal provisioned. Deliver its credential through secure local setup.'); setCreate(false); setLabel(''); resource.refresh();
      } catch (failure) { setError(failure); } finally { setBusy(false); }
    }}>
      <OutletPicker value={outlet} onChange={setOutlet} activeOnly /><label>Label<input required maxLength={80} value={label} onChange={event => setLabel(event.target.value)} /></label>
      {!displays && <p className="field-help">The credential is shown once. Configure the separate terminal through your approved local procedure.</p>}
      <Feedback error={error} /><div className="form-actions"><button className="button button-quiet" type="button" onClick={() => setCreate(false)} disabled={busy}>Cancel</button><button className="button button-solid" disabled={busy || !outlet}>{busy ? 'Saving…' : displays ? 'Register' : 'Provision'}</button></div>
    </form></Modal>}
    {action && <ConfirmDialog title={action.kind === 'pairing' ? 'Generate display pairing token' : action.kind === 'rotate-key' ? 'Rotate terminal key' : action.kind === 'sensor-reset' ? 'Record sensor reset' : displays ? 'Revoke display' : 'Revoke terminal'}
      description={action.kind === 'pairing' ? 'Current display credentials and earlier pairing tokens are revoked immediately. A new token is shown once and expires in exactly ten minutes. Enter it on the PC’s /display page.' : action.kind === 'rotate-key' ? 'A new secret is shown once. Previous keys expire after at most 24 hours.' : action.kind === 'sensor-reset' ? 'Only confirm after an authorized physical sensor wipe or replacement. Every live binding is revoked and the epoch increases.' : displays ? 'This immediately revokes every credential and outstanding pairing token for this display. It can be re-paired later.' : 'This revokes the registration and associated terminal credentials and bindings where applicable.'}
      onClose={() => setAction(null)} onConfirm={async reason => {
        const data = await client.request((displays ? '/super/displays/' : '/super/hardware/') + action.record.id + '/' + action.kind, 'POST',
          action.kind === 'sensor-reset' && 'sensor_epoch' in action.record ? { reason, expected_sensor_epoch: action.record.sensor_epoch, confirm_physical_reset: physical } : { reason });
        if (action.kind === 'rotate-key') {
          const result = hardwareRotationSchema.parse(data);
          setSecret('Device ID: ' + result.device_id + '\nKey ID: ' + result.key_id + '\nSecret (base64url): ' + result.secret_base64url + '\nOld keys expire: ' + result.old_key_expires_at);
        }
        if (action.kind === 'pairing') {
          const result = pairingResultSchema.parse(data); setSecret(result.pairing_token);
          setNotice(action.record.label + ': pairing token expires ' + new Date(result.expires_at).toLocaleString() + '. Open /display on the intended PC.');
        } else setNotice(action.kind === 'rotate-key' ? 'Terminal key rotated.' : action.kind === 'sensor-reset' ? 'Sensor reset recorded.' : 'Registration revoked.');
        resource.refresh();
      }}>
      {action.kind === 'sensor-reset' && <label className="check-label"><input type="checkbox" required checked={physical} onChange={event => setPhysical(event.target.checked)} />I confirm the physical sensor reset was completed</label>}
    </ConfirmDialog>}
  </>;
}
export function HardwareBindings() {
  const { hwDeviceId = '' } = useParams(), { client } = useAuth();
  const terminal = useResource('/admin/hardware/' + hwDeviceId, hardwareSchema);
  const [cursor, setCursor] = useState<string | null>(null);
  const bindings = useResource('/admin/hardware/' + hwDeviceId + '/bindings?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), bindingsPage);
  const [employeeCursor, setEmployeeCursor] = useState<string | null>(null);
  const employees = useResource(terminal.data ? '/admin/outlets/' + terminal.data.outlet_id + '/employees?limit=100' + (employeeCursor ? '&cursor=' + encodeURIComponent(employeeCursor) : '') : null, employeesPage);
  const [create, setCreate] = useState(false), [employee, setEmployee] = useState(''), [slot, setSlot] = useState(''), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(), [notice, setNotice] = useState(''), [revoke, setRevoke] = useState<Binding | null>(null);
  if (terminal.loading) return <Loading text="Loading terminal…" />;
  if (terminal.error || !terminal.data) return <ResourceError message={terminal.error} denied={terminal.denied} retry={terminal.refresh} />;
  return <>
    <Link className="text-link back-link" to="/admin/hardware">← Terminals</Link><div className="page-heading"><div><div className="eyebrow">SENSOR IDENTITY</div><h1>{terminal.data.label}</h1><p>Sensor epoch {terminal.data.sensor_epoch} · Configuration {terminal.data.config_version}</p></div>
      <button className="button button-solid" disabled={terminal.data.status !== 'ACTIVE'} onClick={() => setCreate(true)}>Bind employee</button></div>
    <Feedback success={notice} /><section className="data-panel">{bindings.loading ? <Loading text="Loading bindings…" /> : bindings.error ? <ResourceError message={bindings.error} denied={bindings.denied} retry={bindings.refresh} /> :
      !bindings.data?.items.length ? <div className="empty-state"><h2>No sensor bindings</h2><p>Record a binding after authorized enrollment on the separate fingerprint terminal.</p></div> :
        <div className="table-scroll"><table><thead><tr><th>Slot</th><th>Epoch / revision</th><th>Employee</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {bindings.data.items.map(binding => <tr key={binding.id}><td>{binding.slot}</td><td>{binding.sensor_epoch} / {binding.revision}</td><td>{employees.data?.items.find(user => user.id === binding.employee_id)?.name ?? binding.employee_id}</td><td>{binding.active ? 'Active' : 'Revoked'}</td><td>{binding.active && <button className="text-link danger-link" onClick={() => setRevoke(binding)}>Revoke binding</button>}</td></tr>)}
        </tbody></table></div>}</section>
    <PageControls first previous={!!cursor} next={bindings.data?.next_cursor} busy={bindings.loading} onPrevious={() => setCursor(null)} onNext={() => setCursor(bindings.data?.next_cursor ?? null)} />
    {create && <Modal title="Bind employee to sensor slot" onClose={() => setCreate(false)} busy={busy}><form className="form-stack" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError(undefined);
      try {
        await client.request('/admin/hardware/' + hwDeviceId + '/bindings/' + slot, 'PUT', { employee_id: employee, sensor_epoch: terminal.data!.sensor_epoch, reason });
        setCreate(false); setNotice('Sensor binding created.'); bindings.refresh(); terminal.refresh();
      } catch (failure) { setError(failure); } finally { setBusy(false); }
    }}>
      {employees.loading ? <Loading text="Loading employees…" /> : employees.error ? <ResourceError message={employees.error} retry={employees.refresh} /> :
        <label>Employee<select required value={employee} onChange={event => setEmployee(event.target.value)}><option value="">Choose an active employee</option>{employees.data?.items.filter(user => user.active).map(user => <option key={user.id} value={user.id}>{user.name} · {user.login}</option>)}</select></label>}
      {employees.data?.next_cursor && <button type="button" className="text-link" onClick={() => setEmployeeCursor(employees.data!.next_cursor)}>More employees</button>}
      <label>Sensor slot<input required type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} value={slot} onChange={event => setSlot(event.target.value)} /></label>
      <label>Reason<textarea required minLength={10} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <Feedback error={error} /><div className="form-actions"><button className="button button-quiet" type="button" onClick={() => setCreate(false)} disabled={busy}>Cancel</button><button className="button button-solid" disabled={busy || !employee}>{busy ? 'Saving…' : 'Create binding'}</button></div>
    </form></Modal>}
    {revoke && <ConfirmDialog title="Revoke sensor binding" description="The historical binding remains recorded. This slot must receive a new revision before another employee is assigned."
      onClose={() => setRevoke(null)} onConfirm={async reason => {
        await client.request('/admin/hardware/' + hwDeviceId + '/bindings/' + revoke.slot, 'DELETE', { expected_revision: revoke.revision, reason });
        setNotice('Sensor binding revoked.'); bindings.refresh(); terminal.refresh();
      }} />}
  </>;
}
