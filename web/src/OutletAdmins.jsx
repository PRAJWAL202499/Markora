import React, { useEffect, useState } from 'react';
import { apiRequest } from './auth.js';
import { ActionForm, DataTable, Field, Options, Result, useData } from './ManagementUi.jsx';

import { StatusBadge } from './AdminVisuals.jsx';

export function OutletAdmins({ outlets, organizationCode, changed }) {
  const [outletId, setOutletId] = useState('');
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [editor, setEditor] = useState(null);
  const [credentials, setCredentials] = useState(null);
  const params = new URLSearchParams({ page, pageSize: 25 });
  if (outletId) params.set('outletId', outletId);
  const admins = useData(`outlet-admins?${params}`, version);
  const outletNames = new Map(outlets.map(outlet => [outlet.id, outlet.name]));

  useEffect(() => {
    if (!admins.data) return;
    const lastPage = Math.max(1, Math.ceil(admins.data.total / admins.data.pageSize));
    if (page > lastPage) setPage(lastPage);
  }, [admins.data, page]);

  function open(mode, admin) {
    setCredentials(null);
    setEditor({ mode, admin });
  }

  function saved(notice) {
    changed(notice);
    setEditor(null);
    setVersion(value => value + 1);
  }

  return <section aria-labelledby="outlet-admins-title">
    <div className="manage-heading">
      <h2 id="outlet-admins-title">Outlet admins</h2>
      <button className="secondary accent-action" disabled={!outlets.length} onClick={() => open('create')}>Assign outlet admin</button>
    </div>
    {!outlets.length && <p>Create an outlet before assigning its administrator.</p>}
    <div className="manage-tools">
      <Field label="Filter outlet admins by outlet">
        <Options items={outlets} label="All outlets" required={false} value={outletId} onChange={event => {
          setOutletId(event.target.value);
          setPage(1);
          setEditor(null);
          setCredentials(null);
        }} />
      </Field>
    </div>
    {credentials && <section className="manage-panel" aria-label="Outlet admin sign-in details">
      <h3>Sign-in details</h3>
      <p>Share these privately. The administrator must change the temporary password at first sign-in.</p>
      <dl>
        <dt>Organization code</dt><dd>{organizationCode}</dd>
        <dt>Username</dt><dd>{credentials.username}</dd>
        <dt>Temporary password</dt><dd><code>{credentials.password}</code></dd>
      </dl>
      <button className="secondary" onClick={() => setCredentials(null)}>Dismiss credentials</button>
    </section>}
    {editor?.mode === 'create' && <ActionForm title="Assign outlet admin" submit="Create account"
      onCancel={() => setEditor(null)} onSubmit={async form => {
        const { admin, temporaryPassword } = await apiRequest('outlet-admins', { body: Object.fromEntries(form) });
        setCredentials({ username: admin.username, password: temporaryPassword });
        setPage(1);
        saved('Outlet administrator assigned.');
      }}>
      <Field name="fullName" label="Full name" maxLength={150} />
      <Field name="username" label="Username" pattern={'[A-Za-z0-9._\\-]{1,64}'} maxLength={64} autoCapitalize="none" spellCheck={false} />
      <Field label="Assigned outlet">
        <Options name="outletId" items={outlets} defaultValue={outletId || (outlets.length === 1 ? outlets[0].id : '')} />
      </Field>
    </ActionForm>}
    {editor?.admin && <ActionForm key={`${editor.mode}/${editor.admin.id}`} title={editor.mode} submit={editor.mode}
      onCancel={() => setEditor(null)} onSubmit={async () => {
        const path = `outlet-admins/${editor.admin.id}`;
        if (editor.mode === 'Delete account') {
          await apiRequest(path, { method: 'DELETE' });
          saved('Outlet administrator deleted.');
        } else if (editor.mode === 'Reset password') {
          const data = await apiRequest(`${path}/reset-password`, { body: {} });
          setCredentials({ username: editor.admin.username, password: data.temporaryPassword });
          saved('Temporary password reset.');
        } else {
          const admin = await apiRequest(path, { method: 'PATCH', body: { active: !editor.admin.active } });
          saved(admin.active ? 'Outlet administrator reactivated.' : 'Outlet administrator deactivated.');
        }
      }}>
      <p>{editor.admin.username} · {outletNames.get(editor.admin.outletId) ?? 'Assigned outlet'}</p>
      <p>{editor.mode === 'Reactivate account' ? 'Restore access to this outlet.'
        : editor.mode === 'Reset password' ? 'This replaces the current password and ends existing sessions.'
        : editor.mode === 'Delete account' ? 'This permanently removes access and ends all sessions. The username stays reserved, and attendance and audit history are preserved.'
          : 'This ends existing sessions and prevents future sign-in until reactivated.'}</p>
    </ActionForm>}
    <Result state={admins}>{data => data.items.length ? <>
      <DataTable label="Outlet admins" columns={['Full name', 'Username', 'Outlet', 'Account', 'Actions']} rows={data.items}
        row={admin => <tr key={admin.id}>
          <td>{admin.fullName ?? '—'}</td><td>{admin.username}</td><td>{outletNames.get(admin.outletId) ?? '—'}</td>
          <td><StatusBadge status={admin.active ? 'ACTIVE' : 'INACTIVE'}>{admin.active ? 'Active' : 'Inactive'}</StatusBadge></td>
          <td><div className="actions">
            <button className="secondary" onClick={() => open(admin.active ? 'Deactivate account' : 'Reactivate account', admin)}>
              {admin.active ? 'Deactivate' : 'Reactivate'}
            </button>
            <button className="secondary" onClick={() => open('Reset password', admin)}>Reset password</button>
            <button className="secondary caution" onClick={() => open('Delete account', admin)}>Delete</button>
          </div></td>
        </tr>} />
      <div className="pagination">
        <p role="status">Page {data.page} · {data.total} outlet admins</p>
        <div>
          <button className="secondary" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
          <button className="secondary" disabled={data.page * data.pageSize >= data.total} onClick={() => setPage(data.page + 1)}>Next</button>
        </div>
      </div>
    </> : <p className="directory-empty" role="status">No outlet admins in this scope yet. {data.total === 0 && '0 outlet admins.'}</p>}</Result>
  </section>;
}
