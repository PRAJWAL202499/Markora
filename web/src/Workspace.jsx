import React, { useEffect, useState } from 'react';
import { AdminIcon, StatusBadge } from './AdminVisuals.jsx';
import { useData } from './ManagementUi.jsx';
import { AuthField, passwordLengthError, useAuthForm } from './AuthUi.jsx';

export function AccountForm({ mode, role, onDone }) {
  const register = mode === 'register';
  const minimum = register || (role && role !== 'EMPLOYEE') ? 15 : 10;
  const passwordName = register ? 'password' : 'newPassword';
  const passwordHint = register || role ? `Use ${minimum}–128 characters.`
    : 'Use 15–128 characters for an admin password or 10–128 characters for an employee password.';
  const { busy, fields, message, submit } = useAuthForm(register ? 'register' : 'change-password', {
    prepare: values => register ? {
      organizationName: values.organizationName.trim(),
      username: values.username.trim(),
      email: values.email.trim(),
      password: values.password,
      // Registration needs an initial value. Super admins can change it in Settings.
      lateAllowanceMinutes: 15,
    } : values,
    validate: body => ({
      ...(register && {
        organizationName: body.organizationName ? undefined : 'Enter your organization name.',
        username: /^[a-z0-9._-]{1,64}$/i.test(body.username) ? undefined : 'Use 1–64 letters, numbers, dots, underscores or hyphens.',
      }),
      [passwordName]: passwordLengthError(body[passwordName], minimum) ||
        (!register && body.currentPassword === body.newPassword ? 'Choose a different password.' : undefined),
    }),
    onSuccess: onDone,
  });

  return (
    <>
      <header>
        <h1 id="page-title">{register ? 'Create an organization' : 'Change your password'}</h1>
        <p>{register ? 'Set up a Markora workspace and its first super-admin account.'
          : 'Choose a new password. You’ll sign in again before continuing.'}</p>
      </header>
      <form className="auth-form" onSubmit={submit} aria-busy={busy}>
        {register ? <>
          <AuthField name="organizationName" label="Organization name" error={fields.organizationName} maxLength={120} autoComplete="organization" />
          <AuthField name="username" label="Administrator username" error={fields.username} autoComplete="username"
            autoCapitalize="none" spellCheck={false} />
          <AuthField name="email" label="Recovery email" error={fields.email} type="email" maxLength={254} autoComplete="email" />
        </> : <AuthField name="currentPassword" label="Current password" error={fields.currentPassword}
          type="password" autoComplete="current-password" />}
        <AuthField name={passwordName} label={register ? 'Password' : 'New password'} hint={passwordHint}
          error={fields[passwordName]} type="password" autoComplete="new-password" />
        {message && <p className="error" role="alert">{message}</p>}
        <button className="primary" disabled={busy}>
          {register ? (busy ? 'Creating organization…' : 'Create organization') : (busy ? 'Changing password…' : 'Change password')}
        </button>
      </form>
    </>
  );
}

export function EmployeeDirectory({ outlets = [], onManage, canDelete }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState({ search: '', page: 1 });
  const [outlet, setOutlet] = useState('');
  const outletNames = new Map(outlets.map(item => [item.id, item.name]));
  const params = new URLSearchParams({ page: query.page, pageSize: 25 });
  if (query.search) params.set('search', query.search);
  if (query.outlet) params.set('outletId', query.outlet);
  const { data, error, retry } = useData(`employees?${params}`);
  const lastPage = data && Math.max(1, Math.ceil(data.total / data.pageSize));
  const result = lastPage >= query.page ? data : null;

  useEffect(() => {
    if (lastPage && query.page > lastPage) setQuery({ ...query, page: lastPage });
  }, [query, lastPage]);

  return (
    <section className="directory" aria-labelledby="employees-title">
      <form className="directory-search" onSubmit={event => { event.preventDefault(); setQuery({ search: search.trim(), outlet, page: 1 }); }}>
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
      {error ? <div><p className="error" role="alert">{error}</p><button className="secondary" onClick={retry}>Retry</button></div>
        : !result ? <p role="status">Loading employees…</p>
        : !result.items.length ? <p className="directory-empty" role="status">{query.search ? 'No employees match your search.' : 'No employees match the selected outlet.'}</p>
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
              <button className="secondary" disabled={result.page <= 1} onClick={() => setQuery({ ...query, page: result.page - 1 })}>Previous</button>
              <button className="secondary" disabled={result.page * result.pageSize >= result.total} onClick={() => setQuery({ ...query, page: result.page + 1 })}>Next</button>
            </div>
          </div>
        </>}
    </section>
  );
}
