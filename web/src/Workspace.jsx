import React, { useEffect, useState } from 'react';
import { apiRequest, authRequest } from './auth.js';

import { AdminIcon, StatusBadge } from './AdminVisuals.jsx';

export function AccountForm({ mode, role, onDone }) {
  const register = mode === 'register';
  const minimum = register || (role && role !== 'EMPLOYEE') ? 15 : 10;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (register) {
      for (const field of ['organizationName', 'username', 'email']) body[field] = body[field].trim();
      // Registration still requires an initial value. Super admins can change it in Settings.
      body.lateAllowanceMinutes = 15;
    }
    const length = [...body[register ? 'password' : 'newPassword']].length;
    if (length < minimum || length > 128) {
      setError(`Use ${minimum}–128 characters.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await authRequest(register ? 'register' : 'change-password', { body });
      onDone(data);
    } catch (failure) {
      setError(Object.values(failure.fields ?? {}).join(' ') || (failure.status ? failure.message : 'Could not reach the service. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header>
        <h1 id="page-title">{register ? 'Register organization' : 'Change password'}</h1>
        <p>{register ? 'Create your organization and its first administrator account.' : 'Choose a new password before opening your workspace.'}</p>
      </header>
      <form onSubmit={submit} aria-busy={busy}>
        {register ? <>
          <Field name="organizationName" label="Organization name" maxLength={120} autoComplete="organization" />
          <Field name="username" label="Administrator username" pattern="[A-Za-z0-9._\-]{1,64}" autoComplete="username" />
          <Field name="email" label="Recovery email" type="email" maxLength={254} autoComplete="email" />
        </> : <Field name="currentPassword" label="Current password" type="password" autoComplete="current-password" />}
        <Field name={register ? 'password' : 'newPassword'}
          label={register || role ? `New password (at least ${minimum} characters)` : 'New password'}
          type="password" autoComplete="new-password" />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : register ? 'Create organization' : 'Change password'}
        </button>
      </form>
    </>
  );
}

function Field({ name, label, ...props }) {
  return <div className="field"><label htmlFor={name}>{label}</label><input id={name} name={name} required {...props} /></div>;
}

export function EmployeeDirectory({ outlets = [], onManage, canDelete, version }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState({ search: '', page: 1 });
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [outlet, setOutlet] = useState('');
  const outletNames = new Map(outlets.map(item => [item.id, item.name]));

  function load(next) {
    setError('');
    setResult(null);
    setQuery(next);
  }

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError('');
    const params = new URLSearchParams({ page: query.page, pageSize: 25 });
    if (query.search) params.set('search', query.search);
    if (query.outlet) params.set('outletId', query.outlet);
    apiRequest(`employees?${params}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(data => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
        if (query.page > lastPage) setQuery({ ...query, page: lastPage });
        else setResult(data);
      })
      .catch(failure => {
        if (!controller.signal.aborted) setError(failure.status ? failure.message : 'Could not load employees. Try again.');
      });
    return () => controller.abort();
  }, [query, version]);

  return (
    <section className="directory" aria-labelledby="employees-title">
      <form className="directory-search" onSubmit={event => { event.preventDefault(); load({ search: search.trim(), outlet, page: 1 }); }}>
        <div className="field">
          <label htmlFor="employee-search">Search employees</label>
          <div className="search-input"><AdminIcon name="search" /><input placeholder="Search employees..." id="employee-search" type="search" maxLength={100} value={search} onChange={event => setSearch(event.target.value)} /></div>
        </div>
        {outlets.length > 1 && <div className="field">
          <label htmlFor="directory-outlet">Filter by outlet</label>
          <select id="directory-outlet" value={outlet} onChange={event => setOutlet(event.target.value)}>
            <option value="">All outlets</option>
            {outlets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>}
        <button className="secondary">Search</button>
      </form>
      {error ? <div><p className="error" role="alert">{error}</p><button className="secondary" onClick={() => load({ ...query })}>Retry</button></div>
        : !result ? <p role="status">Loading employees…</p>
        : !result.items.length ? <p className="directory-empty" role="status">{query.search ? 'No employees match your search.' : 'No employees in your scope yet.'}</p>
        : <>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Employee directory">
            <table className="employee-table" role="table">
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Employee ID</th><th scope="col" role="columnheader">Full name</th><th scope="col" role="columnheader">Username</th><th scope="col" role="columnheader">Outlet</th><th scope="col" role="columnheader">Account</th><th scope="col" role="columnheader">Device</th>{onManage && <th scope="col" role="columnheader">Actions</th>}</tr></thead>
              <tbody role="rowgroup">{result.items.map(employee => <tr key={employee.id} role="row">
                <td role="cell" data-label="Employee ID">{employee.employeeCode}</td>
                <td role="cell" data-label="Full name">{employee.fullName}</td>
                <td role="cell" data-label="Username">{employee.username}</td>
                <td role="cell" data-label="Outlet">{outletNames.get(employee.outletId) ?? '—'}</td>
                <td role="cell" data-label="Account"><StatusBadge status={employee.active ? 'ACTIVE' : 'INACTIVE'}>{employee.active ? 'Active' : 'Inactive'}</StatusBadge></td>
                <td role="cell" data-label="Device"><StatusBadge status={employee.deviceStatus}>{{ APPROVED: 'Approved', PENDING: 'Pending', REVOKED: 'Revoked' }[employee.deviceStatus] ?? '—'}</StatusBadge></td>
                {onManage && <td role="cell"><div className="actions">
                  <button className="secondary" onClick={() => onManage('Edit employee', employee)}>Edit</button>
                  <button className={employee.active ? 'secondary caution' : 'secondary'} onClick={() => onManage(employee.active ? 'Deactivate' : 'Reactivate', employee)}>{employee.active ? 'Deactivate' : 'Reactivate'}</button>
                  <button className="secondary" onClick={() => onManage('Reset password', employee)}>Reset password</button>
                  {canDelete && <button className="secondary caution" onClick={() => onManage('Delete employee', employee)}>Delete</button>}
                </div></td>}
              </tr>)}</tbody>
            </table>
          </div>
          <div className="pagination">
            <p role="status">Page {result.page} · {result.total} employees</p>
            <div>
              <button className="secondary" disabled={result.page <= 1} onClick={() => load({ ...query, page: result.page - 1 })}>Previous</button>
              <button className="secondary" disabled={result.page * result.pageSize >= result.total} onClick={() => load({ ...query, page: result.page + 1 })}>Next</button>
            </div>
          </div>
        </>}
    </section>
  );
}
