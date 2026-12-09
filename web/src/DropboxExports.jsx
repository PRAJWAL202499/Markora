import React, { useState } from 'react';
import { apiRequest } from './auth.js';
import { ActionForm, DataTable, Field, Result, useDashboardData, useData } from './ManagementUi.jsx';
import { PageResults, queryPath, readable } from './AttendanceAdmin.jsx';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const formatDate = value => value ? new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
}).format(new Date(value)) + ' IST' : '—';

export function DropboxSettings({ settings, callback }) {
  const cache = useDashboardData();
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [schedule, setSchedule] = useState(settings);
  const connection = useData('dropbox/status');
  const status = connection.data;
  const feedback = notice || (status && callback === 'connected' && status.connected ? 'Dropbox connected.' : '');

  return <section aria-labelledby="dropbox-title">
    <div className="manage-heading"><h2 id="dropbox-title">Dropbox exports</h2></div>
    {callback === 'error' && !notice && <p className="error" role="alert">Dropbox authorization did not complete. You can try connecting again.</p>}
    {feedback && <p className="notice" role="status">{feedback}</p>}
    <Result state={connection}>{data => <>
      {data.connected ? <section className="manage-panel" aria-label="Dropbox connection">
        <h3>Dropbox connected</h3>
        <dl>
          <dt>Next scheduled run</dt><dd>{formatDate(data.nextRun)}</dd>
          <dt>Last successful upload</dt><dd>{formatDate(data.lastSuccess)}</dd>
        </dl>
        {data.lastError && <p className="error" role="alert">{data.lastError}</p>}
        <button className="secondary caution" onClick={() => setConfirm(true)}>Disconnect Dropbox</button>
      </section> : <ActionForm title="Connect Dropbox" submit="Connect Dropbox" onSubmit={async () => {
        const { authorizationUrl } = await apiRequest('dropbox/connect', { method: 'POST' });
        const destination = new URL(authorizationUrl);
        if (destination.origin !== 'https://www.dropbox.com' || destination.pathname !== '/oauth2/authorize') {
          throw { status: 400, message: 'The service returned an unexpected Dropbox authorization link.' };
        }
        location.assign(destination.href);
      }}>
        <p>Connect your organization’s Dropbox account to receive scheduled attendance CSV files.</p>
      </ActionForm>}
    </>}</Result>
    {confirm && <ActionForm title="Confirm Dropbox disconnection" submit="Disconnect" onCancel={() => setConfirm(false)} onSubmit={async () => {
      await apiRequest('dropbox/disconnect', { method: 'POST' });
      setConfirm(false);
      setNotice('Dropbox disconnected.');
      cache.invalidate('dropbox/status');
    }}>
      <p>Disconnecting pauses scheduled uploads. Existing files stay in Dropbox.</p>
    </ActionForm>}
    <ActionForm title="Weekly export schedule" submit="Save weekly schedule" onSubmit={async form => {
      const updated = await apiRequest('settings', { method: 'PATCH', body: {
        weeklyExportDay: Number(form.get('weeklyExportDay')),
        weeklyExportTime: form.get('weeklyExportTime'),
      } });
      setSchedule(updated);
      setNotice('Weekly export schedule saved.');
      cache.invalidate('settings', 'dropbox/status');
    }}>
      <Field label="Weekly export day"><select name="weeklyExportDay" defaultValue={schedule.weeklyExportDay ?? ''} required>
        <option value="">Choose a day</option>
        {weekdays.map((day, index) => <option key={day} value={index + 1}>{day}</option>)}
      </select></Field>
      <Field label="Weekly export time (IST)" type="time" name="weeklyExportTime" defaultValue={schedule.weeklyExportTime ?? ''} />
      <p className="help">Monthly exports become due at midnight IST on the third day of the following month.</p>
    </ActionForm>
  </section>;
}

export function ExportHistory({ relatedId, clearRelated }) {
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const cache = useDashboardData();
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const jobs = useData(relatedId ? 'exports' : queryPath('exports', { type, status }, page), Boolean(relatedId));

  async function retry(id) {
    setPending(id);
    setError('');
    setNotice('');
    try {
      await apiRequest('exports/' + id + '/retry', { method: 'POST' });
      setNotice('Export queued for the next scheduler run.');
      if (!relatedId && status === 'FAILED') setPage(1);
      cache.invalidate('exports', 'dropbox/status', 'notifications');
    } catch (failure) {
      setError(failure.status ? failure.message : 'Could not queue the export. Try again.');
    } finally {
      setPending(null);
    }
  }

  const table = rows => <DataTable label="Dropbox export history" columns={['Period', 'Status', 'Dropbox file', 'Attempts', 'Last upload', 'Actions']}
    rows={rows} row={job => <tr key={job.id}>
      <td><span className="attendance-state">{readable(job.type)}</span><br />{job.periodStart} to {job.periodEnd}</td>
      <td><span className="attendance-state">{readable(job.status)}</span>{job.lastError && <small className="report-code">{job.lastError}</small>}</td>
      <td>{job.path ?? '—'}</td><td>{job.attempts}</td><td>{formatDate(job.lastSuccess)}</td>
      <td>{job.status === 'FAILED' && <button className="secondary" disabled={Boolean(pending)} onClick={() => retry(job.id)}>
        {pending === job.id ? 'Queuing…' : 'Retry export'}</button>}</td>
    </tr>} />;

  return <section aria-labelledby="exports-title">
    <div className="manage-heading"><h2 id="exports-title">Export history</h2>
      {relatedId && <button className="secondary" onClick={clearRelated}>Show all exports</button>}
    </div>
    {!relatedId && <div className="actions manage-tools">
      <Field label="Export frequency"><select value={type} onChange={event => { setType(event.target.value); setPage(1); }}>
        <option value="">All frequencies</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option>
      </select></Field>
      <Field label="Export status"><select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
        <option value="">All statuses</option><option value="QUEUED">Queued</option><option value="FAILED">Failed</option><option value="SUCCEEDED">Succeeded</option>
      </select></Field>
    </div>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {relatedId ? <Result state={jobs}>{items => {
      const job = items.find(item => item.id === relatedId);
      return job ? table([job]) : <p role="status">This export is unavailable.</p>;
    }}</Result> : <PageResults state={jobs} setPage={setPage} empty="No exports match these filters.">{table}</PageResults>}
  </section>;
}
