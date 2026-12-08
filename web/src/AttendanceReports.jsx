import React, { useState } from 'react';
import { AdminIcon } from './AdminVisuals.jsx';
import { apiRequest } from './auth.js';
import { ActionForm, DataTable, Field, Options, saveDownload, useData } from './ManagementUi.jsx';
import { indiaDate, PageResults, queryPath, readable } from './AttendanceAdmin.jsx';

const reportColumns = [
  ['Scheduled', 'scheduledDays'], ['Full days', 'fullDays'], ['Half days', 'halfDays'],
  ['Absent', 'absentDays'], ['Off', 'offDays'], ['Holidays worked', 'holidayWorkedDays'],
  ['Pending', 'pendingDays'], ['Credit', 'totalCredit'],
];

export function AttendanceReports({ outlets, version }) {
  const today = indiaDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [outletId, setOutlet] = useState('');
  const [employeeId, setEmployee] = useState('');
  const [throughDate, setThroughDate] = useState('');
  const [page, setPage] = useState(1);
  const [download, setDownload] = useState('');
  const scope = { outletId, employeeId };
  const filters = { month, throughDate, ...scope };
  const employees = useData(queryPath('employees', { outletId }), version, true);
  const reports = useData(month ? queryPath('reports/monthly', filters, page) : null, version);
  const names = new Map(outlets.map(outlet => [outlet.id, outlet.name]));

  return <section className="reports-page" aria-label="Attendance reports">
    <div className="manage-heading">
      <div><h2>Reports</h2><p>Review monthly employee attendance.</p></div>
      <div className="actions">
        <button className="secondary accent-action" disabled={!month} onClick={() => setDownload('monthly')}><AdminIcon name="download" />Download monthly</button>
        <button className="secondary" onClick={() => setDownload('daily')}><AdminIcon name="download" />Download daily</button>
      </div>
    </div>
    <div className="actions manage-tools">
      <Field label="Month" type="month" value={month} max={today.slice(0, 7)} onChange={event => {
        setMonth(event.target.value);
        setThroughDate('');
        setPage(1);
      }} />
      <Field label="Through date (optional)" type="date" required={false} value={throughDate}
        min={month ? month + '-01' : undefined} disabled={!month} onChange={event => {
          setThroughDate(event.target.value);
          setPage(1);
        }} />
      <Field label="Outlet"><Options items={outlets} label="All visible outlets" required={false} value={outletId}
        onChange={event => { setOutlet(event.target.value); setEmployee(''); setPage(1); }} /></Field>
      <Field label="Employee"><Options items={(employees.data ?? []).map(item => ({ id: item.id, name: item.fullName + ' · ' + item.employeeCode }))}
        label="All employees" required={false} value={employeeId} disabled={!employees.data}
        onChange={event => { setEmployee(event.target.value); setPage(1); }} /></Field>
    </div>
    {employees.error && <p className="error" role="alert">Employee filter unavailable. <button className="secondary" onClick={employees.retry}>Retry</button></p>}
    {download && <ActionForm key={download} title={download === 'monthly' ? 'Download monthly report' : 'Download daily report'}
      submit="Download report" onCancel={() => setDownload('')} onSubmit={async form => {
        const { from, to, format } = Object.fromEntries(form);
        const monthly = download === 'monthly';
        const params = monthly ? filters : { ...scope, from, to };
        const file = await apiRequest(queryPath('reports/' + download + '/download', { ...params, format }), { file: format });
        saveDownload(file, 'attendance-' + (monthly ? month : from + '_to_' + to) + '.' + format);
        setDownload('');
      }}>
      {download === 'daily' && <>
        <Field label="From" name="from" type="date" defaultValue={month ? month + '-01' : today} />
        <Field label="To" name="to" type="date" defaultValue={today} />
      </>}
      <Field label="Format"><select name="format"><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV (.csv)</option></select></Field>
    </ActionForm>}
    {month ? <PageResults state={reports} empty="No attendance results match these filters." setPage={setPage}>{items =>
      <DataTable label="Monthly attendance" columns={['Employee', 'Outlet', ...reportColumns.map(([label]) => label)]} rows={items}
        row={row => <tr key={row.employeeId}>
          <td>{row.fullName}<small className="report-code">{row.employeeCode}</small></td><td>{names.get(row.outletId) ?? '—'}</td>
          {reportColumns.map(([, field]) => <td key={field} data-metric={Number(row[field]) > 0 ? field : undefined}>{row[field]}</td>)}
        </tr>} />
    }</PageResults> : <p>Select a month to view attendance totals.</p>}
  </section>;
}

export function Notifications({ state, setPage, changed, navigate, openExport }) {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  async function markRead(id) {
    setError('');
    setPending(id);
    try {
      await apiRequest('notifications/' + id + '/read', { method: 'POST' });
      changed('Notification marked as read.');
    } catch (failure) {
      setError(failure.status ? failure.message : 'Could not reach notifications. Try again.');
    } finally {
      setPending(null);
    }
  }
  return <section aria-label="Notifications">
    <div className="manage-heading"><h2>Notifications</h2>{state.data && <p>{state.data.unreadCount} unread</p>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    <PageResults state={state} empty="No notifications yet." setPage={setPage}>{items =>
      <DataTable label="Notifications" columns={['Event', 'Received', 'Status', 'Actions']} rows={items} row={item => <tr key={item.id}>
        <td className="attendance-state">{readable(item.type)}</td>
        <td>{new Date(item.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</td>
        <td>{item.readAt ? 'Read' : 'Unread'}</td>
        <td><div className="actions">
          {!item.readAt && <button className="secondary" disabled={Boolean(pending)} onClick={() => markRead(item.id)}>Mark as read</button>}
          {['EARLY_OUT', 'MISSING_OUT', 'DEVICE_APPROVAL'].includes(item.type) &&
            <button className="secondary" onClick={() => navigate('Reviews')}>Open reviews</button>}
          {item.type === 'EXPORT_FAILURE' && openExport && <button className="secondary"
            onClick={() => openExport(item.relatedId)}>Open export</button>}
        </div></td>
      </tr>} />
    }</PageResults>
  </section>;
}
